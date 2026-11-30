# Factorised gene matches

`FactorisedMatches` represents directed sequence matches and their gene memberships without storing a record for every implied gene pair. It is exported from `clustermap.mjs` and as `ClusterMap.FactorisedMatches` in the browser bundle. Explicit gene and coordinate-span links remain supported by `CompactLinkStore` and ordinary link arrays.

```js
import { ClusterMap, FactorisedMatches } from "clustermap";

const base = FactorisedMatches.fromTransferred({
  genes: ["gene-a", "gene-b", "gene-c"],
  geneClusterRanks: new Uint32Array([0, 1, 2]),
  setOffsets: new Uint32Array([0, 2, 3]),
  setGenes: new Uint32Array([0, 2, 1]),
  querySet: new Uint32Array([0]),
  targetSet: new Uint32Array([1]),
  identity: new Float32Array([0.9]),
  similarity: new Float32Array([0.95]),
});

// Supply the ordinary chart hierarchy, groups and other figure data as usual.
chartData.links = base;
d3.select(container).datum(chartData).call(ClusterMap());
```

The example match implies `gene-a` → `gene-b`; `gene-c` → `gene-b` is not eligible because its original cluster rank is later. Reordering displayed rows does not change eligibility.

## Input and ownership

`genes` contains unique stable IDs in original analysis cluster/locus/gene order, including unmatched genes. `geneClusterRanks` has one original cluster index for each gene, in nondecreasing order. This extra column is required by clustermap: it must not infer the analysis order from the current displayed rows. A rank identifies exactly one cluster in the chart hierarchy.

`setOffsets` has `setCount + 1` entries, starts at zero and ends at `setGenes.length`. `setGenes` contains indexes into `genes`, grouped by set and ordered by original gene index. A gene can occur in at most one set; unmatched genes need not appear. Each directed set pair occurs at most once. All four match columns have equal lengths; set indexes must be in bounds, and scores must be finite with `0 <= identity <= similarity <= 1`. Index and offset columns are `Uint32Array`; scores are `Float32Array`. The number of implied links is not restricted to 32 bits.

`new FactorisedMatches(input)` copies the typed columns and gene dictionary. `FactorisedMatches.fromTransferred(input)` validates first, then transfers the column buffers into the source; all caller views of those buffers become detached. Use this when Clinker can give up ownership. A Rust-to-JavaScript copy may still occur before worker transfer. Do not mutate arrays owned by the source.

Individual link IDs are deterministic strings encoding the ordered gene-ID pair. Prefer IDs returned from the chart or `linksForClusters()` over constructing strings. `chart.data().links` is a `FactorisedMatches` source for this input, not an array. `get(uid)` and `has(uid)` look up an individual link. `linksForClusters(a, b)` accepts **original numeric cluster ranks**, yields eligible links in analysis order, and does not depend on display order. `values()` streams all links and can take considerable time for large inputs; it does not retain the expanded result.

To include explicit gene or coordinate-span links in the same figure, combine the two unedited sources:

```js
import { MixedLinkStore } from "clustermap";
const base = new MixedLinkStore({ matches, links: explicitLinks });
chartData.links = base;
```

`matches` is a `FactorisedMatches` and `explicitLinks` is a `CompactLinkStore`. Explicit IDs must not start with `factorised:`. The factorised links precede explicit links in source and painter order; best-match filtering considers both together. The same compact figure export and restore methods accept the mixed base. Save both underlying bases in the host project; the mixed figure snapshot contains sparse edits for each.

## Figure and project persistence

Use the existing compact figure interface with the original unedited base:

```js
const figureBlob = chart.exportCompactProjectBlob({ base });
const figure = JSON.parse(await figureBlob.text());
chart.loadCompactProject(figure, { base });
```

The figure contains sparse link edits and a base fingerprint; loading rejects a different base. The fingerprint is a mismatch check, not an authentication guarantee. Persist the base separately in the host project, once, together with the figure and remaining analysis data. For a `MixedLinkStore`, the factorised source is `base.matches` and the explicit source is `base.links`.

For a `FactorisedMatches` source, `genes` returns an owned dictionary copy. `columnLengths` gives element counts, and `columnChunks(name)` yields independent, bounded `Uint8Array` chunks in little-endian order for `geneClusterRanks`, `setOffsets`, `setGenes`, `querySet`, `targetSet`, `identity` and `similarity`. All elements are four bytes; the last two columns are float32 and the others are uint32. The host archive must record the schema, lengths and dictionary, validate its contents, and reconstruct typed arrays before creating a source.

After appending data or reanalysis, `newBase.withEditsFrom(previousSource)` transfers sparse edits only when each edited directed gene pair still exists with the same original scores; it throws otherwise. The caller must separately ensure that the rest of the analysis remains consistent. Normal `chart.project()` and `chart.exportProjectBlob()` are not supported for this source: use compact figure export plus host-owned base storage.

## Current limits

The Links editor streams pages rather than building a global link index. Search and sorting apply to the current page, as stated in the UI. Moving forwards continues the stream; navigating backwards or changing the current page's search or sort restarts it and can be slow for later pages. Automatic grouping handles factorised matches, including deleted individual links, but large real-world datasets and WebGPU/SVG drag previews still require profiling and end-to-end validation. The public figure export has been tested with small fixtures; the Clinker archive integration and large-project save/reopen must be tested in Clinker.
