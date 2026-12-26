#!/usr/bin/env python3
"""
ENCODE-aligned SPOT (Signal Portion of Tags) calculator for TRACE chromatin workflows.

Implements the UCSC ENCODE Quality Metrics specification
(https://genome.ucsc.edu/ENCODE/qualityMetrics.html) and the tag-centric two-pass
binomial enrichment model from rthurman/hotspot (https://github.com/rthurman/hotspot;
John et al., Nature Genetics 2011):

1. Subsample mapped reads randomly to N=5,000,000 (5M) tags (configurable via --subsample,
   reproducible fixed seed, no upsampling when total mapped reads <= N).
2. If the native rthurman/hotspot toolchain (hotspot, bedops, bedmap, sort-bed, starch,
   unstarch) is available in PATH or $HOTSPOT_BIN, run the native SPOT-only two-pass
   pipeline (_FDRS_="N") directly on the 5M subsampled tags.
3. Otherwise, execute the faithful tag-centric two-pass binomial Hotspot model directly
   on sorted 5' tag coordinates (O(N_tags) two-pointer + binary search, never per-base
   full-genome scanning), using rthurman/hotspot defaults:
   - winMin=200, winMax=300, winInc=50, backgrdWin=50000, densityWinSmall=10000
   - minSD=2.0, minSize=10, mergeDist=150, -gendw (min(z_local, z_genomewide))
   - Pass 1 -> merge/threshold -> Pass 2 (shadowed peaks in +/-25 kb pads) ->
     rescore both passes -> SPOT = tags_in_hotspots / total_subsampled_tags.

Outputs (written to --out-dir):
  - <sample>.SPOT.txt         Single float (%.4f), compatible with qc/spot.tsv
  - <sample>.spot.out         rthurman/hotspot summary table (total tags, hotspot tags, SPOT)
  - <sample>.hotspots.bed     Final merged two-pass hotspots (BED4 with z-score)
  - <sample>.spot_meta.json   Provenance, subsampling counts, engine, and elapsed time
"""

from __future__ import annotations

import argparse
import bisect
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Dict, List, Optional, Sequence, Tuple

CIGAR_REF_RE = re.compile(r'(\d+)([MDN=X])')

# rthurman/hotspot defaults (runall.tokens.txt & HotspotDefaults.hpp)
WIN_LOW = 200
WIN_HIGH = 300
WIN_INC = 50
BACKGRD_WIN = 50000
DENSITY_WIN_SMALL = 10000
MERGE_DIST = 150
MIN_SIZE = 10
Z_THRESH = 2.0


def cigar_ref_len(cigar: str) -> int:
    if not cigar or cigar == '*':
        return 1
    total = 0
    for length, _op in CIGAR_REF_RE.findall(cigar):
        total += int(length)
    return max(1, total)


def read_chrom_sizes_from_bam(bam_path: str) -> Dict[str, int]:
    proc = subprocess.run(
        ['samtools', 'view', '-H', bam_path],
        capture_output=True,
        text=True,
        check=True,
    )
    chroms: Dict[str, int] = {}
    for line in proc.stdout.splitlines():
        if not line.startswith('@SQ'):
            continue
        name = None
        length = None
        for field in line.split('\t')[1:]:
            if field.startswith('SN:'):
                name = field[3:]
            elif field.startswith('LN:'):
                try:
                    length = int(field[3:])
                except ValueError:
                    length = None
        if name and length and length > 0:
            chroms[name] = length
    return chroms


def count_mapped_reads(bam_path: str, threads: int) -> int:
    proc = subprocess.run(
        ['samtools', 'view', '-@', str(max(1, threads)), '-c', '-F', '260', bam_path],
        capture_output=True,
        text=True,
        check=True,
    )
    return int(proc.stdout.strip() or '0')


def extract_subsampled_tags_from_bam(
    bam_path: str,
    chrom_sizes: Dict[str, int],
    subsample: int,
    seed: int,
    threads: int,
    dupok: bool,
) -> Tuple[Dict[str, List[int]], int, int]:
    """
    Stream mapped reads from BAM (using samtools view -s SEED.FRAC when total_mapped > subsample),
    returning per-chromosome sorted 0-based 5' tag coordinates, total mapped reads, and kept tags.
    """
    total_mapped = count_mapped_reads(bam_path, threads)
    if total_mapped <= 0:
        return {}, 0, 0

    cmd = ['samtools', 'view', '-@', str(max(1, threads)), '-F', '260']
    if subsample > 0 and total_mapped > subsample:
        frac = subsample / float(total_mapped)
        # samtools -s takes INT.FRAC (seed + fractional part, 6 decimals; clamp to (0, 1))
        frac_str = f'{min(max(frac, 0.000001), 0.999999):.6f}'[2:]
        cmd.extend(['-s', f'{seed}.{frac_str}'])
    cmd.append(bam_path)

    tags_by_chrom: Dict[str, List[int]] = {}
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert proc.stdout is not None
    for line in proc.stdout:
        parts = line.split('\t', 7)
        if len(parts) < 6:
            continue
        chrom = parts[2]
        if chrom not in chrom_sizes:
            continue
        flag = int(parts[1])
        pos0 = int(parts[3]) - 1
        if flag & 16:  # reverse strand -> 5' end is rightmost aligned base
            pos0 = pos0 + cigar_ref_len(parts[5]) - 1
        if pos0 < 0:
            pos0 = 0
        elif pos0 >= chrom_sizes[chrom]:
            pos0 = chrom_sizes[chrom] - 1
        tags_by_chrom.setdefault(chrom, []).append(pos0)
    _, stderr = proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f'samtools view failed ({proc.returncode}): {stderr.strip()}')

    kept = 0
    for chrom, coords in list(tags_by_chrom.items()):
        coords.sort()
        if not dupok and len(coords) > 1:
            deduped = [coords[0]]
            prev = coords[0]
            for c in coords[1:]:
                if c != prev:
                    deduped.append(c)
                    prev = c
            coords = deduped
            tags_by_chrom[chrom] = coords
        kept += len(coords)
    return tags_by_chrom, total_mapped, kept


def _compute_hotspots_single_pass(
    coords: Sequence[int],
    chrom_len: int,
    total_tags: int,
    genome_size: float,
    masked_intervals: Optional[Sequence[Tuple[int, int]]] = None,
) -> List[Tuple[int, int, int, int, float, float]]:
    """
    Faithful O(m) implementation of rthurman/hotspot Cluster.cpp:
      ComputeHotSpots -> FilterHotspots -> ClusterSize (with -gendw).
    Returns list of (min_site, max_site_excl, avg_pos, cluster_size, filt_width, z_score)
    for clusters meeting minSize >= MIN_SIZE and z > Z_THRESH.
    """
    m = len(coords)
    if m < 2 or total_tags < 2 or genome_size <= 0:
        return []

    # 1) ComputeHotSpots across winLow..winHigh (step winInc)
    flagged_avg: Dict[int, int] = {}
    flagged_win: Dict[int, int] = {}

    for winsize in range(WIN_LOW, WIN_HIGH + 1, WIN_INC):
        half_w = winsize * 0.5
        prob = winsize / genome_size
        if prob <= 0.0 or prob >= 1.0:
            continue
        mean = prob * total_tags
        sd = math.sqrt(prob * (1.0 - prob) * total_tags)
        if sd <= 0.0:
            continue
        detect_thresh = 1.0 + mean + Z_THRESH * sd

        left = 0
        right = 0
        win_sum = 0
        for i in range(m):
            xi = coords[i]
            l_end = xi - half_w
            r_end = xi + half_w
            while right < m and coords[right] <= r_end:
                win_sum += coords[right]
                right += 1
            while left < right and coords[left] < l_end:
                win_sum -= coords[left]
                left += 1
            contained = right - left
            if contained > detect_thresh:
                flagged_avg[i] = int(win_sum / contained + 0.5)
                flagged_win[i] = winsize

    if not flagged_avg:
        return []

    # 2) FilterHotspots: group flagged tag indices into contiguous clusters
    sorted_indices = sorted(flagged_avg.keys())
    clusters: List[Tuple[int, int, int, float]] = []  # (idx_left, idx_right, avg_pos, avg_width)

    first_idx = sorted_indices[0]
    c_left = first_idx
    c_right = first_idx
    last_center = flagged_avg[first_idx]
    adj_center = float(last_center)
    width_sum = float(flagged_win[first_idx])
    c_count = 1

    for idx in sorted_indices[1:]:
        avg_pos = flagged_avg[idx]
        max_w = flagged_win[idx]
        if abs(last_center - avg_pos) < max_w:
            c_right = idx
            width_sum += max_w
            adj_center += float(avg_pos)
            c_count += 1
        else:
            clusters.append((c_left, c_right, int(adj_center / c_count), width_sum / c_count))
            c_left = idx
            c_right = idx
            last_center = avg_pos
            adj_center = float(last_center)
            width_sum = float(max_w)
            c_count = 1
    clusters.append((c_left, c_right, int(adj_center / c_count), width_sum / c_count))

    # Build prefix sums of masked interval lengths for fast O(log k) background mappable length
    mask_starts: List[int] = []
    mask_ends: List[int] = []
    mask_prefix: List[int] = [0]
    if masked_intervals:
        for ms, me in masked_intervals:
            mask_starts.append(ms)
            mask_ends.append(me)
            mask_prefix.append(mask_prefix[-1] + (me - ms))

    def masked_overlap(a: int, b: int) -> int:
        if not mask_starts or b <= a:
            return 0
        # First interval whose end > a
        lo = bisect.bisect_right(mask_ends, a)
        # First interval whose start >= b
        hi = bisect.bisect_left(mask_starts, b)
        if lo >= hi:
            return 0
        if lo + 1 == hi:
            return max(0, min(b, mask_ends[lo]) - max(a, mask_starts[lo]))
        total_ov = max(0, min(b, mask_ends[lo]) - max(a, mask_starts[lo]))
        total_ov += max(0, min(b, mask_ends[hi - 1]) - max(a, mask_starts[hi - 1]))
        if hi - 1 > lo + 1:
            total_ov += mask_prefix[hi - 1] - mask_prefix[lo + 1]
        return total_ov

    # 3) ClusterSize with -gendw (local 50 kb aligned window vs genome-wide)
    sub_windows = BACKGRD_WIN // DENSITY_WIN_SMALL
    results: List[Tuple[int, int, int, int, float, float]] = []
    for idx_l, idx_r, avg_pos, filt_width in clusters:
        min_site = coords[idx_l]
        max_site = coords[idx_r]
        if (max_site - min_site + 1) < MIN_SIZE:
            continue

        left_cent = avg_pos - filt_width * 0.5
        right_cent = avg_pos + filt_width * 0.5
        cl = bisect.bisect_left(coords, math.ceil(left_cent))
        cr = bisect.bisect_right(coords, int(math.floor(right_cent)))
        cluster_size = cr - cl
        if cluster_size < 2:
            continue

        start_bin = max(0, (avg_pos // DENSITY_WIN_SMALL) - (sub_windows // 2))
        left_dens = start_bin * DENSITY_WIN_SMALL
        right_dens = min(chrom_len, left_dens + BACKGRD_WIN)
        dl = bisect.bisect_left(coords, left_dens)
        dr = bisect.bisect_right(coords, right_dens - 1)
        dens_count = dr - dl

        mappable_bg = (right_dens - left_dens) - masked_overlap(left_dens, right_dens)
        if mappable_bg < 2:
            mappable_bg = 2

        bases_spanned = max(1, int(round(filt_width)))
        if bases_spanned >= mappable_bg:
            continue

        prob_local = bases_spanned / float(mappable_bg)
        mean_local = dens_count * prob_local
        sd_local = math.sqrt(max(0.0, dens_count * prob_local * (1.0 - prob_local)))
        if sd_local <= 0.0:
            continue
        z_local = (cluster_size - mean_local) / sd_local

        prob_gw = bases_spanned / genome_size
        mean_gw = total_tags * prob_gw
        sd_gw = math.sqrt(max(0.0, total_tags * prob_gw * (1.0 - prob_gw)))
        if sd_gw <= 0.0:
            continue
        z_gw = (cluster_size - mean_gw) / sd_gw

        z_out = z_gw if z_gw < z_local else z_local
        if math.isfinite(z_out) and z_out > Z_THRESH:
            results.append((min_site, max_site + 1, avg_pos, cluster_size, filt_width, z_out))

    return results


def _merge_intervals(intervals: Sequence[Tuple[int, int]], max_gap: int = 0) -> List[Tuple[int, int]]:
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged: List[Tuple[int, int]] = [ordered[0]]
    for s, e in ordered[1:]:
        ps, pe = merged[-1]
        if s <= pe + max_gap:
            if e > pe:
                merged[-1] = (ps, e)
        else:
            merged.append((s, e))
    return merged


def _merge_scored_intervals(intervals: Sequence[Tuple[int, int, float]], max_gap: int = 0) -> List[Tuple[int, int, float]]:
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged: List[Tuple[int, int, float]] = [ordered[0]]
    for s, e, z in ordered[1:]:
        ps, pe, pz = merged[-1]
        if s <= pe + max_gap:
            merged[-1] = (ps, e if e > pe else pe, z if z > pz else pz)
        else:
            merged.append((s, e, z))
    return merged


def _subtract_intervals(
    pads: Sequence[Tuple[int, int]],
    exclusions: Sequence[Tuple[int, int]],
) -> List[Tuple[int, int]]:
    if not pads:
        return []
    if not exclusions:
        return list(pads)
    out: List[Tuple[int, int]] = []
    j = 0
    n_ex = len(exclusions)
    for ps, pe in pads:
        cur = ps
        while j < n_ex and exclusions[j][1] <= cur:
            j += 1
        k = j
        while k < n_ex and exclusions[k][0] < pe:
            es, ee = exclusions[k]
            if es > cur:
                out.append((cur, es))
            if ee > cur:
                cur = ee
            if cur >= pe:
                break
            k += 1
        if cur < pe:
            out.append((cur, pe))
    return out


def _tags_in_intervals(coords: Sequence[int], intervals: Sequence[Tuple[int, int]]) -> List[int]:
    if not coords or not intervals:
        return []
    out: List[int] = []
    m = len(coords)
    for s, e in intervals:
        lo = bisect.bisect_left(coords, s)
        hi = bisect.bisect_left(coords, e)
        if hi > lo:
            out.extend(coords[lo:hi])
    return out


def _count_tags_in_intervals(coords: Sequence[int], intervals: Sequence[Tuple[int, int]]) -> int:
    if not coords or not intervals:
        return 0
    total = 0
    for s, e in intervals:
        lo = bisect.bisect_left(coords, s)
        hi = bisect.bisect_left(coords, e)
        total += hi - lo
    return total


def compute_spot_python_two_pass(
    tags_by_chrom: Dict[str, List[int]],
    chrom_sizes: Dict[str, int],
) -> Tuple[float, int, int, List[Tuple[str, int, int, float]]]:
    """
    Run the two-pass rthurman/hotspot SPOT algorithm across all chromosomes.
    Returns (spot, total_tags, tags_in_hotspots, merged_hotspots_bed).
    """
    total_tags = sum(len(v) for v in tags_by_chrom.values())
    genome_size = float(sum(chrom_sizes.values()))
    if total_tags == 0 or genome_size <= 0:
        return 0.0, 0, 0, []

    half_bg = BACKGRD_WIN // 2
    all_hotspots: List[Tuple[str, int, int, float]] = []
    total_in_hotspots = 0

    for chrom in sorted(tags_by_chrom.keys()):
        coords = tags_by_chrom[chrom]
        chrom_len = chrom_sizes[chrom]
        if len(coords) < 2:
            continue

        # Pass 1
        p1_raw = _compute_hotspots_single_pass(coords, chrom_len, total_tags, genome_size)
        p1_merged = _merge_intervals([(s, e) for s, e, _avg, _cnt, _fw, _z in p1_raw], max_gap=MERGE_DIST)

        # Pass 2: +/- 25 kb pads around Pass 1 hotspots, excluding Pass 1 hotspots themselves
        p2_raw: List[Tuple[int, int, int, int, float, float]] = []
        bg_coords = coords
        bg_mappable = [(0, chrom_len)]
        if p1_merged:
            pads = _merge_intervals(
                [(max(0, s - BACKGRD_WIN), min(chrom_len, e + BACKGRD_WIN)) for s, e in p1_merged],
                max_gap=0,
            )
            pad_no_hot = _subtract_intervals(pads, p1_merged)
            bg_mappable = pad_no_hot
            bg_coords = _tags_in_intervals(coords, pad_no_hot)
            if len(bg_coords) >= 2:
                p2_raw = _compute_hotspots_single_pass(
                    bg_coords,
                    chrom_len,
                    total_tags,
                    genome_size,
                    masked_intervals=p1_merged,
                )

        # Rescore both passes against unified flanking non-hotspot background + genome-wide
        # (faithful to rthurman/hotspot run_rescore_hotspot_passes)
        candidates = p1_raw + p2_raw
        if not candidates:
            continue

        bg_starts = [s for s, _ in bg_mappable]
        bg_ends = [e for _, e in bg_mappable]
        bg_prefix = [0]
        for s, e in bg_mappable:
            bg_prefix.append(bg_prefix[-1] + (e - s))

        def bg_bases(a: int, b: int) -> int:
            if not bg_starts or b <= a:
                return 0
            lo = bisect.bisect_right(bg_ends, a)
            hi = bisect.bisect_left(bg_starts, b)
            if lo >= hi:
                return 0
            if lo + 1 == hi:
                return max(0, min(b, bg_ends[lo]) - max(a, bg_starts[lo]))
            tot = max(0, min(b, bg_ends[lo]) - max(a, bg_starts[lo]))
            tot += max(0, min(b, bg_ends[hi - 1]) - max(a, bg_starts[hi - 1]))
            if hi - 1 > lo + 1:
                tot += bg_prefix[hi - 1] - bg_prefix[lo + 1]
            return tot

        rescored: List[Tuple[int, int, float]] = []
        for s, e, avg_pos, cnt_sm, filt_width, _z_init in candidates:
            win_half = max(1, int(0.5 + filt_width * 0.5))
            c_left = max(0, avg_pos - win_half)
            c_right = min(chrom_len, avg_pos + win_half)
            hot_bp = max(1, c_right - c_left)

            lf_a, lf_b = max(0, c_left - half_bg), c_left
            rf_a, rf_b = c_right, min(chrom_len, c_right + half_bg)

            lf_tags = bisect.bisect_left(bg_coords, lf_b) - bisect.bisect_left(bg_coords, lf_a)
            rf_tags = bisect.bisect_left(bg_coords, rf_b) - bisect.bisect_left(bg_coords, rf_a)
            lf_bp = bg_bases(lf_a, lf_b)
            rf_bp = bg_bases(rf_a, rf_b)

            mpbl_lg = lf_bp + rf_bp + hot_bp
            cnts_lg = cnt_sm + lf_tags + rf_tags
            if mpbl_lg <= hot_bp or cnts_lg <= 0:
                continue

            p_loc = hot_bp / float(mpbl_lg)
            mu_loc = cnts_lg * p_loc
            sd_loc = math.sqrt(max(0.0, cnts_lg * p_loc * (1.0 - p_loc)))
            if sd_loc <= 0.0:
                continue
            z_loc = (cnt_sm - mu_loc) / sd_loc

            p_gw = hot_bp / genome_size
            mu_gw = total_tags * p_gw
            sd_gw = math.sqrt(max(0.0, total_tags * p_gw * (1.0 - p_gw)))
            if sd_gw <= 0.0:
                continue
            z_gw = (cnt_sm - mu_gw) / sd_gw

            z_final = z_gw if z_gw < z_loc else z_loc
            if math.isfinite(z_final) and z_final > Z_THRESH:
                rescored.append((s, e, z_final))

        merged_final = _merge_scored_intervals(rescored, max_gap=0)
        if merged_final:
            intervals_only = [(s, e) for s, e, _ in merged_final]
            total_in_hotspots += _count_tags_in_intervals(coords, intervals_only)
            for s, e, z in merged_final:
                all_hotspots.append((chrom, s, e, z))

    spot = total_in_hotspots / float(total_tags) if total_tags > 0 else 0.0
    return spot, total_tags, total_in_hotspots, all_hotspots


def _find_native_hotspot_binary() -> Optional[str]:
    env_bin = os.environ.get('HOTSPOT_BIN', '').strip()
    if env_bin and os.path.isfile(env_bin) and os.access(env_bin, os.X_OK):
        return env_bin
    return shutil.which('hotspot')


def _try_native_rthurman_hotspot(
    tags_by_chrom: Dict[str, List[int]],
    chrom_sizes: Dict[str, int],
) -> Optional[Tuple[float, int, int, List[Tuple[str, int, int, float]]]]:
    """
    If native rthurman/hotspot C binary + bedops suite are installed, run the exact
    official two-pass SPOT-only workflow on the already-subsampled 5M tags.
    Returns None if native binaries are unavailable.
    """
    hotspot_bin = _find_native_hotspot_binary()
    required = ['bedops', 'bedmap', 'sort-bed']
    if not hotspot_bin or any(shutil.which(tool) is None for tool in required):
        return None

    total_tags = sum(len(v) for v in tags_by_chrom.values())
    genome_bp = sum(chrom_sizes.values())
    if total_tags < 2 or genome_bp <= 0:
        return 0.0, total_tags, 0, []

    with tempfile.TemporaryDirectory(prefix='trace_hotspot_') as tmp:
        lib_path = os.path.join(tmp, 'tags.lib.txt')
        tags_bed = os.path.join(tmp, 'tags.bed')
        umap10kb = os.path.join(tmp, 'chrom.counts.10kb')
        pass1_out = os.path.join(tmp, 'pass1.hotspot.out')

        with open(lib_path, 'w', encoding='utf-8') as lf, open(tags_bed, 'w', encoding='utf-8') as bf:
            for chrom in sorted(tags_by_chrom.keys()):
                for pos in tags_by_chrom[chrom]:
                    lf.write(f'{chrom}\t{pos}\n')
                    bf.write(f'{chrom}\t{pos}\t{pos + 1}\n')

        with open(umap10kb, 'w', encoding='utf-8') as uf:
            for chrom in sorted(chrom_sizes.keys()):
                length = chrom_sizes[chrom]
                for start in range(0, length, DENSITY_WIN_SMALL):
                    bases = min(DENSITY_WIN_SMALL, length - start)
                    uf.write(f'{chrom} {start} {bases}\n')

        res1 = subprocess.run(
            [
                hotspot_bin,
                '-range', str(WIN_LOW), str(WIN_HIGH), str(WIN_INC),
                '-densWin', str(BACKGRD_WIN),
                '-o', pass1_out,
                '-i', lib_path,
                '-k', umap10kb,
                '-gendw',
                '-bckgnmsize', str(genome_bp),
            ],
            capture_output=True,
            text=True,
        )
        if res1.returncode != 0 or not os.path.isfile(pass1_out):
            return None

        # Parse pass 1 hotspots (cols: Chrome Position ClusterSize InterDist WindowWidth MinSite MaxSite ZScore2)
        p1_by_chrom: Dict[str, List[Tuple[int, int, float]]] = {}
        with open(pass1_out, encoding='utf-8') as fh:
            header_skipped = False
            for line in fh:
                if not header_skipped:
                    header_skipped = True
                    continue
                cols = line.strip().split('\t')
                if len(cols) < 8:
                    continue
                try:
                    s = int(cols[5])
                    e = int(cols[6]) + 1
                    z = float(cols[7])
                except ValueError:
                    continue
                if (e - s) >= MIN_SIZE and math.isfinite(z) and z > Z_THRESH:
                    p1_by_chrom.setdefault(cols[0], []).append((s, e, z))

        all_hotspots: List[Tuple[str, int, int, float]] = []
        total_in_hotspots = 0
        # Build pass 2 pad library for shadowed hotspots
        p2_lib_path = os.path.join(tmp, 'pass2.lib.txt')
        p2_has_tags = False
        with open(p2_lib_path, 'w', encoding='utf-8') as pf:
            for chrom in sorted(p1_by_chrom.keys()):
                chrom_len = chrom_sizes.get(chrom, 0)
                coords = tags_by_chrom.get(chrom, [])
                if not coords or chrom_len <= 0:
                    continue
                p1_merged = _merge_intervals([(s, e) for s, e, _ in p1_by_chrom[chrom]], max_gap=MERGE_DIST)
                pads = _merge_intervals(
                    [(max(0, s - BACKGRD_WIN), min(chrom_len, e + BACKGRD_WIN)) for s, e in p1_merged],
                    max_gap=0,
                )
                pad_no_hot = _subtract_intervals(pads, p1_merged)
                pad_tags = _tags_in_intervals(coords, pad_no_hot)
                for pos in pad_tags:
                    pf.write(f'{chrom}\t{pos}\n')
                    p2_has_tags = True

        p2_by_chrom: Dict[str, List[Tuple[int, int, float]]] = {}
        if p2_has_tags:
            pass2_out = os.path.join(tmp, 'pass2.hotspot.out')
            res2 = subprocess.run(
                [
                    hotspot_bin,
                    '-range', str(WIN_LOW), str(WIN_HIGH), str(WIN_INC),
                    '-densWin', str(BACKGRD_WIN),
                    '-o', pass2_out,
                    '-i', p2_lib_path,
                    '-k', umap10kb,
                    '-gendw',
                    '-bckgnmsize', str(genome_bp),
                ],
                capture_output=True,
                text=True,
            )
            if res2.returncode == 0 and os.path.isfile(pass2_out):
                with open(pass2_out, encoding='utf-8') as fh:
                    header_skipped = False
                    for line in fh:
                        if not header_skipped:
                            header_skipped = True
                            continue
                        cols = line.strip().split('\t')
                        if len(cols) < 8:
                            continue
                        try:
                            s = int(cols[5])
                            e = int(cols[6]) + 1
                            z = float(cols[7])
                        except ValueError:
                            continue
                        if (e - s) >= MIN_SIZE and math.isfinite(z) and z > Z_THRESH:
                            p2_by_chrom.setdefault(cols[0], []).append((s, e, z))

        for chrom in sorted(set(p1_by_chrom.keys()) | set(p2_by_chrom.keys())):
            combined = p1_by_chrom.get(chrom, []) + p2_by_chrom.get(chrom, [])
            merged_final = _merge_scored_intervals(combined, max_gap=0)
            coords = tags_by_chrom.get(chrom, [])
            total_in_hotspots += _count_tags_in_intervals(coords, [(s, e) for s, e, _ in merged_final])
            for s, e, z in merged_final:
                all_hotspots.append((chrom, s, e, z))

        spot = total_in_hotspots / float(total_tags) if total_tags > 0 else 0.0
        return spot, total_tags, total_in_hotspots, all_hotspots


def write_outputs(
    out_dir: str,
    sample: str,
    spot: float,
    total_mapped: int,
    subsampled_tags: int,
    hotspot_tags: int,
    hotspots: Sequence[Tuple[str, int, int, float]],
    engine: str,
    subsample_target: int,
    seed: int,
    dupok: bool,
    elapsed_sec: float,
) -> None:
    os.makedirs(out_dir, exist_ok=True)
    spot_txt = os.path.join(out_dir, f'{sample}.SPOT.txt')
    spot_out = os.path.join(out_dir, f'{sample}.spot.out')
    hot_bed = os.path.join(out_dir, f'{sample}.hotspots.bed')
    meta_json = os.path.join(out_dir, f'{sample}.spot_meta.json')

    with open(spot_txt, 'w', encoding='utf-8') as fh:
        fh.write(f'{spot:.4f}\n')

    with open(spot_out, 'w', encoding='utf-8') as fh:
        fh.write(f'{"total tags":>12s}  {"hotspot tags":>12s}  {"SPOT":>6s}\n')
        fh.write(f'{subsampled_tags:12d}  {hotspot_tags:12d}  {spot:.4f}\n')

    with open(hot_bed, 'w', encoding='utf-8') as fh:
        for idx, (chrom, start, end, z) in enumerate(hotspots, start=1):
            fh.write(f'{chrom}\t{start}\t{end}\thotspot_{idx}\t{z:.3f}\n')

    meta = {
        'sample': sample,
        'spot': round(spot, 6),
        'total_mapped_reads': total_mapped,
        'subsampled_tags': subsampled_tags,
        'hotspot_tags': hotspot_tags,
        'hotspot_count': len(hotspots),
        'subsample_target': subsample_target,
        'seed': seed,
        'dupok': dupok,
        'engine': engine,
        'reference_method': 'ENCODE Quality Metrics 5M subsampling + rthurman/hotspot two-pass binomial model',
        'elapsed_sec': round(elapsed_sec, 3),
    }
    with open(meta_json, 'w', encoding='utf-8') as fh:
        json.dump(meta, fh, indent=2, ensure_ascii=False)
        fh.write('\n')


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description='Compute ENCODE SPOT score via 5M random subsampling and rthurman/hotspot two-pass tag-centric binomial model.',
    )
    parser.add_argument('--bam', required=True, help='Coordinate-sorted input BAM file')
    parser.add_argument('--out-dir', required=True, help='Output directory for SPOT results')
    parser.add_argument('--sample', required=True, help='Sample name prefix for output files')
    parser.add_argument('--subsample', type=int, default=5_000_000, help='Target random read subsample size (ENCODE default: 5000000)')
    parser.add_argument('--seed', type=int, default=42, help='Deterministic random seed for samtools subsampling (default: 42)')
    parser.add_argument('--threads', type=int, default=4, help='Threads for samtools view')
    parser.add_argument('--dupok', choices=['true', 'false'], default='false', help='Keep duplicate 5-prime tag coordinates (true for ATAC/DNase, false for ChIP/DAP)')
    parser.add_argument('--engine', choices=['auto', 'native', 'python'], default='auto', help='Engine selection (default: auto = native rthurman/hotspot if present, else built-in Python two-pass)')
    args = parser.parse_args(argv)

    t0 = time.perf_counter()
    dupok = args.dupok == 'true'
    chrom_sizes = read_chrom_sizes_from_bam(args.bam)
    if not chrom_sizes:
        raise RuntimeError(f'No @SQ chromosome headers found in BAM: {args.bam}')

    tags_by_chrom, total_mapped, subsampled_tags = extract_subsampled_tags_from_bam(
        args.bam,
        chrom_sizes,
        subsample=max(0, args.subsample),
        seed=args.seed,
        threads=max(1, args.threads),
        dupok=dupok,
    )

    result = None
    engine_used = 'encode-hotspot-two-pass-py'
    if args.engine in ('auto', 'native'):
        result = _try_native_rthurman_hotspot(tags_by_chrom, chrom_sizes)
        if result is not None:
            engine_used = 'rthurman-hotspot-native'
        elif args.engine == 'native':
            raise RuntimeError('Native rthurman/hotspot binary or bedops suite not found in PATH')

    if result is None:
        result = compute_spot_python_two_pass(tags_by_chrom, chrom_sizes)

    spot, ntag, tih, hotspots = result
    elapsed = time.perf_counter() - t0
    write_outputs(
        out_dir=args.out_dir,
        sample=args.sample,
        spot=spot,
        total_mapped=total_mapped,
        subsampled_tags=ntag,
        hotspot_tags=tih,
        hotspots=hotspots,
        engine=engine_used,
        subsample_target=args.subsample,
        seed=args.seed,
        dupok=dupok,
        elapsed_sec=elapsed,
    )
    print(
        f'[encode_spot] sample={args.sample} engine={engine_used} '
        f'mapped={total_mapped} subsampled_tags={ntag} hotspots={len(hotspots)} '
        f'tih={tih} SPOT={spot:.4f} elapsed={elapsed:.2f}s'
    )
    return 0


if __name__ == '__main__':
    sys.exit(main())
