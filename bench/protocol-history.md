# Benchmark protocol history

Earlier format-6 runs used overview zoom 0.35 and shorter gestures; treat these
as different workloads.

Format-8 runs use shorter overview gestures than format-7 and add the disabled
Canvas case. Do not pool timings across these protocol versions.

Format-9 uses intermediate-length overview gestures (72 drag steps, 360px pan,
240px locus move, 28-row reorder, 20 wheel inputs per zoom). Three repetitions
remain the default. Format-8 results describe the earlier shorter workflow.

Format-10 adds selectable synthetic fixture sizes; `large` retains the original
data. Compare results using the recorded fixture, view, and gesture settings.

Format-11 adds the verified trim drag to the workflow and frame sampler. Later
cluster reordering therefore operates on a trimmed locus. Treat this as a new
workload; do not pool its timings with earlier workflows that omitted trimming.

Format-12 adds Web Vitals INP attribution to raw run data. Format-13 adds
per-input next-animation-frame estimates. Format-14 adds common hover/click/menu
actions and fixes the v1 entry-module path. Format-15 adds menu-compatible gene
metadata. Format-16 removes the unreliable context-menu step; don't pool results
across these protocol versions. Format-17 continuously samples input frames for
discrete-only gestures such as flip and adds the per-gesture `gestures.csv`.
Format-18 double-clicks a gene within the locus to isolate the flip from the
overlapping locus drag surface. Format-19 timestamps event receipt with the page
clock to keep input and animation-frame timestamps in the same clock domain; don't
pool latency measurements across this change. Format-20 positions the pointer
and lets the locus-hover transition settle before measuring the flip itself.
Format-21 timestamps animation-frame callback execution rather than its supplied
frame-start timestamp, avoiding negative delays when input is handled in the same
rendering update. Format-22 dispatches the flip's two press/release pairs at the
already-positioned pointer. Format-23 closes each latency sample on the second
RAF so the chart's first scheduled render can run before the sample is recorded.
Format-24 uses Playwright's native double-click sequence again so all resulting
browser events are observed. Format-25 reports latency by event type as well as
gesture. Format-26 filters each gesture to its relevant input event and reports
one row per gesture; flip latency uses only `dblclick`, excluding incidental
pointer movement. Format-27 computes the headline p50/p95 over per-gesture p95
values, with equal weight for each gesture across repeats. This prevents high
input counts in long gestures from diluting slower discrete interactions. Do not
compare primary summaries with earlier formats. Format-28 uses one 1440 × 900
viewport for both views and lowers overview zoom to 0.13 to keep the full fixture
visible; don't compare its overview timings with earlier formats.

