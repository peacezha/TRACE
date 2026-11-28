import { describe, expect, it } from 'vitest';
import { findSchedulerSubmissions } from './submissionCommand';

describe('executable scheduler submissions', () => {
  it.each([
    'echo "=== is there a bsub wrapper? ==="; ls code/step-03*.lsf; head -20 code/step-03.sh',
    "printf '%s\\n' 'bsub < step.sh'", 'grep -n bsub code/step.sh', 'cat /usr/local/bin/bsub',
    'command -v bsub; which sbatch; type qsub', '# bsub < job.sh\nls code',
    "cat > wrapper.sh <<'EOF'\nbsub < step.sh\nEOF\nls code", 'bsub -h', 'sbatch --test-only step.sh',
    'dsub --help', 'dsub step.dsub', "python3 -c 'print(\"bsub\")'",
  ])('does not claim that a diagnostic/script write submitted a job: %s', command => {
    expect(findSchedulerSubmissions(command)).toEqual([]);
  });
  it.each([
    ['bsub < code/step.sh','bsub','code/step.sh'],
    ['cd /x && sbatch --partition normal code/step.sh; squeue','sbatch','code/step.sh'],
    ['qsub "a b.pbs"','qsub','a b.pbs'],
    ['qsub -h job.pbs > receipt.log','qsub','job.pbs'],
    ['sbatch code/run.sh > receipt.log','sbatch','code/run.sh'],
    ['dsub -q arm -aa -s code/run.dsub','dsub','code/run.dsub'],
    ['env FOO=1 /usr/bin/bsub < job.sh','bsub','job.sh'],
    ['timeout 60 command bsub < job.sh','bsub','job.sh'],
    ["bash -lc 'cd /x && bsub < code/run.sh'",'bsub','code/run.sh'],
    ['receipt=$(bsub < step.sh)','bsub','step.sh'],
    ['echo "$(bsub < step.sh)"','bsub','step.sh'],
    ['for s in R18 R24; do bsub < "$s.lsf"; done','bsub','$s.lsf'],
    ['echo bsub; qsub actual.pbs','qsub','actual.pbs'],
  ])('finds the real invocation and its script: %s', (command,scheduler,script) => {
    expect(findSchedulerSubmissions(command)).toEqual([{scheduler,script}]);
  });
  it('handles nested substitutions without treating quoted evidence as execution', () => {
    expect(findSchedulerSubmissions('echo $(echo "$(bsub < run.sh)")')).toEqual([{scheduler:'bsub',script:'run.sh'}]);
    expect(findSchedulerSubmissions("echo '$(bsub < run.sh)'")).toEqual([]);
  });
  it('fingerprints a Slurm wrapped command as a command, never as a script path', () => {
    expect(findSchedulerSubmissions('sbatch --wrap "echo hello" > receipt.log')).toEqual([{scheduler:'sbatch'}]);
  });
});
