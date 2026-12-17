# Gene domain segments

Genes may include an optional `domains` array containing mapped segments. These
records do not affect gene grouping, matches, or links. Coordinates are
**zero-based, half-open nucleotide offsets from the gene's biological 5′ end**.
The coordinates are measured across the genomic span of the parent gene, before
any chart flip or packing. Each interval must satisfy `0 <= start < end <=`
the gene's genomic span length.
Genes with domain segments must have a forward or reverse strand.

```js
{
  uid: "gene-1", start: 1000, end: 4000, strand: 1,
  domains: [
    { accession: "PF00001", name: "Example domain", start: 300, end: 900 },
    { accession: "PF00002", name: "Another domain", start: 1500, end: 2100, colour: "#e87530" }
  ]
}
```

`accession`, `name`, `source`, `colour`, and `hidden` are optional. `source` is a non-empty, format-agnostic string; absent sources are shown as Unknown source. Identical accessions
receive the same default colour; a CSS `colour` overrides it. Inset segments
are clipped to the gene arrow; the optional overlaid style can extend beyond
it. Later segments draw over earlier overlapping segments.
Domains are hidden by default; set `gene.domains.show` to `true` to display them. With domains shown, the default `geneFill: "neutral"` uses a neutral fill for every gene, independently of domain coverage or source visibility. Choose `"group"` for homology colours throughout, or `"mixed"` to use neutral fill only for genes with visible domains. Turning domains off restores homology colours. Set `gene.domains.hiddenSources` to source strings to hide them independently of individual visibility; use an empty string for domains without a source. Segments are retained
in chart data and exported projects, and shown in exported SVG. SVG segments
include a title containing the name or accession.

These offsets describe **mapped genomic sequence**, not amino-acid positions.
A host importing protein-domain hits must map them through the coding sequence,
including strand, phase and exon boundaries. A hit spanning discontinuous coding
segments can be represented by multiple records with the same accession. If
mapping is not reliable, do not supply guessed offsets. Pfam accessions without
boundaries are insufficient to draw segments.

The figure legend groups visible domain colours separately from gene similarity groups. In Appearance → Legend, group and domain visibility, columns, minimum column width, entry height, font size and symbol styles can be adjusted independently; position and margins apply to the whole legend. The legend setting `legend.domains.showSource` controls whether source names appear in labels (default: true), without changing grouping or visibility. Domains with the same source, accession and colour share an entry; sources do not deduplicate overlapping predictions. The figure editor’s Data → Domains table groups domains by source and accession (or name when accession is absent), with gene occurrences and their offsets underneath, and supports search and collapsing. Its inline name editor and colour picker update all occurrences within a domain and source group together; each occurrence’s start and end offsets can be edited independently. The gene context menu also allows editing an occurrence’s name, accession, offsets and colour. All edits support undo and redo.

The synthetic demo at `?fixture=domains` illustrates shared and unique domains.
The `?fixture=real-domains` demo uses four related antiSMASH regions from the
supplied GCF-v2-214287 GenBank collection and the accompanying Clinker project.
It contains 31 genes, 93 Pfam and 84 aSDomain intervals, and 24 original similarity matches. Predictions from different sources may overlap; source controls allow either set to be hidden.
The original feature names, versioned Pfam accessions, mapped genomic
coordinates, similarity scores and group assignments are retained. Group colours
are reassigned for readability in the small subset. Reverse-strand intervals are expressed as offsets from
the gene's biological 5′ end. `scripts/make-real-domains-fixture.py` documents
and reproduces the selection from the original archive and GenBank directory.
The chart does not currently identify the specific segment under the pointer in
Canvas or WebGPU, or provide automatic domain detection.

The companion Clinker checkout contains an in-progress antiSMASH GenBank
importer for `PFAM_domain` and `aSDomain` features with genomic locations.
It associates a domain only with a unique,
matching locus-tagged CDS on the same strand, and checks that every segment
falls within a CDS segment. Clinker discards records that cannot be mapped to a gene reliably. The importer and updated clustermap bundle still need to be
integrated in Clinker. Existing project files need to be regenerated from the
GenBank input to obtain these annotations.
