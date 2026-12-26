#!/usr/bin/env bash
# run.sh <name> <vitest args…>: one timed vitest run, its report kept under ci-results/<name>
name=$1; shift
mkdir -p ci-results
cat /proc/stat | head -1 > /tmp/s0
MAWS_TEST_JUNIT=ci-results/$name.xml NODE_OPTIONS="$NODE_OPTIONS --disable-warning=ExperimentalWarning" /usr/bin/time -v -o /tmp/t pnpm exec vitest run --maxWorkers="${W:-$(nproc)}" --fsModuleCache "$@" > ci-results/$name.log 2>&1
rc=$?
head -1 /proc/stat > /tmp/s1
idle=$(paste -d' ' /tmp/s0 /tmp/s1 | awk '{n=NF/2; t=0; for(i=2;i<=n;i++) t+=$(i+n)-$i; printf "%d", 100*($(5+n)-$5)/t}')
{
echo "=== $name rc=$rc idle=$idle% args: $*"
grep -E 'Elapsed|User time|System time|Maximum resident' /tmp/t
sed 's/\x1b\[[0-9;]*m//g' ci-results/$name.log | grep -E '^ *(Test Files|Tests|Errors|Duration|Import|Transform|Environment|Isolate) |^ *~|FAIL ' | sort -u | cut -c1-230 | head -60
} | tee -a ci-results/summary.txt
du -sm node_modules/.vitest-cache | tee -a ci-results/summary.txt
exit 0
