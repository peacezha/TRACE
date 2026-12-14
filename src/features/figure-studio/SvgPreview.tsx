import React, { memo, useEffect, useMemo, useState } from 'react';
import { resolveImageDataUri, svgToDataUri } from './editableExporters';

// Each SVG gets its own image document. Duplicate clip paths, gradients, and
// stylesheet selectors in imported plots must never alter another layer or the UI.
function imageSource(svg: string) {
  const standalone = svg.replace(/<svg\b[^>]*>/i, tag => {
    const ns = /\sxmlns\s*=/i.test(tag) ? '' : ' xmlns="http://www.w3.org/2000/svg"';
    const xlink = /\sxmlns:xlink\s*=/i.test(tag) ? '' : ' xmlns:xlink="http://www.w3.org/1999/xlink"';
    return tag.replace(/^<svg/i, `<svg${ns}${xlink}`);
  });
  return svgToDataUri(standalone);
}

export const SvgPreview = memo(function SvgPreview({ markup, label }: { markup: string; label: string }) {
  const [resolved, setResolved] = useState<{ markup: string; src: string }>();
  const assets = useMemo(() => [...new Set(Array.from(
    markup.matchAll(/\bhref="(\/api\/figure-studio\/assets\/[a-zA-Z0-9._%-]+)"/g),
    match => match[1],
  ))], [markup]);
  const src = useMemo(() => imageSource(markup), [markup]);

  // Image documents cannot load separate PNGs. Embed only local studio assets
  // in a mixed raster/vector group, and ignore completions for older previews.
  useEffect(() => {
    if (!assets.length) return;
    let active = true;
    void Promise.all(assets.map(resolveImageDataUri)).then(uris => {
      if (!active) return;
      const embedded = assets.reduce((svg, url, index) => svg.replaceAll(`href="${url}"`, `href="${uris[index]}"`), markup);
      setResolved({ markup, src: imageSource(embedded) });
    });
    return () => { active = false; };
  }, [assets, markup]);

  return (
    <img src={resolved?.markup === markup ? resolved.src : src} alt={label} draggable={false} className="h-full w-full object-contain" />
  );
});
