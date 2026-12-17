# Clinker handoff: antiSMASH gene domains

## Status

clustermap.js supports domain segments, including rendering, editing, visibility,
legend entries, undo/redo and SVG export. The real antiSMASH example is available
at `?fixture=real-domains`. The chart data contract and coordinate examples are
in [GENE_DOMAINS.md](GENE_DOMAINS.md). Relevant clustermap.js commits are
`e68b5af` (fixture) and `a5aff44` (domain and sequence feature support).

The companion Clinker checkout already has **uncommitted, in-progress** domain
work; inspect its working tree before making changes and preserve existing work.
The Rust parser, model, plot-data and WASM code contain an initial implementation.
The focused `clinker-core` antiSMASH tests passed in that working tree, including
reverse-strand and split-CDS cases. This is not evidence of a completed web-app
integration or of a released Clinker version.

## Contract and import

- Populate each gene's `domains` array with `{start, end, name, accession}`
  where known. Offsets are zero-based, end-exclusive nucleotides measured from
  the gene's biological 5′ end across its genomic span, before chart flips.
  Each segment must lie within that span. Optional chart fields include `colour`
  and `hidden`.
- The current antiSMASH GenBank work imports `PFAM_domain` and `aSDomain`
  genomic features. It matches a unique locus-tagged CDS on the same strand,
  checks CDS segments, maps forward and reverse strands, and splits a domain
  across CDS segments when required. Review this against representative files.
- Keep ambiguous or unmappable records as `unmappedDomains` with their original
  locations and qualifiers; do not draw guessed positions. Make sure these
  annotations survive the project's serialization and are discoverable to users.
- Do not infer domain boundaries from an accession alone. Existing projects that
  lack source boundaries need GenBank re-import or reprocessing to obtain them.

## Remaining integration

1. Review and complete the existing changes in `crates/clinker-core` (GenBank
   parsing, model, plot data and validation), `crates/clinker-wasm`, and their
   tests. Confirm the project model and save/load path preserve all mapped and
   unmapped fields without losing domain edits.
2. Update the pinned `clustermap.js` revision in the Clinker web dependency and
   lockfile to a reachable revision containing the commits above. Rebuild the
   web assets and WASM with the project's normal tooling.
3. Exercise actual antiSMASH GenBank import in the app, checking forward and
   reverse genes, split CDSs, mapped offsets, ambiguous/unmapped features,
   plotting, legend, edits, visibility, and save/reopen. Add appropriate
   integration coverage across the Rust/WASM/browser boundary.
4. Decide how to present overlapping Pfam and antiSMASH domain predictions.
   Both are currently imported and may overlap. The real-domain fixture uses only
   Pfam records to keep the plot legible. Consider an explicit filter or default;
   do not silently treat distinct annotations as duplicates.

The source fixture generator `scripts/make-real-domains-fixture.py` documents the
example subset and mapping. The original local GenBank collection and project are
not included in this repository.
