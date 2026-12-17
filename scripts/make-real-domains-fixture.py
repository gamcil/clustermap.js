#!/usr/bin/env python3
"""Make the small real-domain demo from the supplied Clinker archive and GenBanks.

Usage: python scripts/make-real-domains-fixture.py PROJECT.clinker GENBANK_DIR
Only PFAM_domain records are displayed: antiSMASH's aSDomain predictions often
cover the same sequence and would obscure the Pfam intervals in this example.
The archive's gene matches, scores and grouping are preserved for these rows.
"""
import array
import copy
import json
from pathlib import Path
import re
import sys
import zipfile

SELECTED = [1001, 1620, 2370, 763]
GROUP_COLOURS = ["#4e79a7", "#e15759", "#59a14f", "#f28e2b", "#b07aa1", "#76b7b2", "#edc949"]
OUTPUT = Path(__file__).resolve().parents[1] / "fixtures" / "real-domains.json"
HEADER = re.compile(r"(?m)^     (?=\S)")
LOCATION = re.compile(r"^(complement\()?([0-9]+)\.\.([0-9]+)(\))?$")


def location(text):
    match = LOCATION.fullmatch(text.strip())
    if not match or bool(match[1]) != bool(match[4]):
        raise ValueError(f"Unsupported location in selected source: {text}")
    return int(match[2]) - 1, int(match[3]), -1 if match[1] else 1


def qualifier(block, key):
    match = re.search(rf'/{re.escape(key)}="([^\"]+)"', block)
    return match.group(1) if match else None


def read_column(archive, name, dtype):
    result = array.array(dtype)
    result.frombytes(archive.read(f"links/{name}.bin"))
    if sys.byteorder != "little":
        result.byteswap()
    return result


def main(project_path, source_dir):
    with zipfile.ZipFile(project_path) as archive:
        project = json.load(archive.open("project.json"))
        figure = project["figure"]
        original = project["analysis"]["analysis"]["clusters"]
        if figure.get("linkEdits", {}).get("deleted") or figure.get("linkEdits", {}).get("updates"):
            raise ValueError("This generator expects the archive's original, unedited links")
        cols = {name: read_column(archive, name, "f" if name in {"identity", "similarity"} else "I")
                for name in ("geneClusterRanks", "setOffsets", "setGenes", "querySet", "targetSet", "identity", "similarity")}

    # Binary match columns use the original analysis order, not the figure's
    # potentially flipped or reordered display coordinates.
    gene_ids = [f"gene-{c}-{l}-{g}" for c, cluster in enumerate(original)
                for l, locus in enumerate(cluster["loci"]) for g, _ in enumerate(locus["genes"])]
    figure_clusters = {cluster["uid"]: cluster for cluster in figure["data"]["clusters"]}
    clusters, selected_genes = [], set()
    for cluster_index in SELECTED:
        raw = original[cluster_index]
        cluster = copy.deepcopy(figure_clusters[f"cluster-{cluster_index}"])
        for locus_index, locus in enumerate(cluster["loci"]):
            locus.pop("offset", None)
            raw_locus = raw["loci"][locus_index]
            locus["start"], locus["end"] = raw_locus["start"], raw_locus["end"]
            by_uid = {gene["uid"]: gene for gene in locus["genes"]}
            locus["genes"] = []
            for gene_index, raw_gene in enumerate(raw_locus["genes"]):
                uid = f"gene-{cluster_index}-{locus_index}-{gene_index}"
                gene = by_uid[uid]
                for field in ("start", "end", "strand"):
                    gene[field] = raw_gene[field]
                gene["bio"] = {field: raw_gene[field] for field in ("start", "end", "strand")}
                gene.pop("domains", None)
                locus["genes"].append(gene)
                selected_genes.add(uid)
        if len(cluster["loci"]) != 1:
            raise ValueError("Selected fixture expects one GenBank record per cluster")
        source = Path(source_dir) / raw["source_file"]
        records = HEADER.split(source.read_text())
        cds, domains = {}, []
        for record in records:
            first = record.splitlines()[0] if record else ""
            match = re.match(r"(CDS|PFAM_domain)\s+(\S+)", first)
            if not match:
                continue
            tag = qualifier(record, "locus_tag")
            if not tag:
                continue
            bounds = location(match[2])
            if match[1] == "CDS":
                if tag in cds:
                    raise ValueError(f"Duplicate CDS locus tag: {source.name} {tag}")
                cds[tag] = bounds
            else:
                name = qualifier(record, "aSDomain") or qualifier(record, "description")
                accessions = re.findall(r'/db_xref="(PF[^\"]+)"', record)
                domains.append((tag, bounds, name, accessions[0] if accessions else None))
        genes = {gene.get("names", {}).get("locus_tag"): gene for gene in cluster["loci"][0]["genes"]}
        for tag, (start, end, strand), name, accession in domains:
            gene = genes.get(tag)
            if not gene or cds.get(tag) != (gene["start"], gene["end"], gene["strand"]):
                raise ValueError(f"Unmatched domain CDS: {source.name} {tag}")
            if strand != gene["strand"] or start < gene["start"] or end > gene["end"] or start >= end:
                raise ValueError(f"Domain outside its CDS: {source.name} {tag}")
            a, b = ((start - gene["start"], end - gene["start"]) if strand == 1
                    else (gene["end"] - end, gene["end"] - start))
            domain = {"start": a, "end": b}
            if name: domain["name"] = name
            if accession: domain["accession"] = accession
            gene.setdefault("domains", []).append(domain)
        clusters.append(cluster)

    # Expand just the selected genes from the archive's factorised matches.
    offsets, members, ranks = cols["setOffsets"], cols["setGenes"], cols["geneClusterRanks"]
    selected_by_set = [[i for i in members[offsets[s]:offsets[s + 1]] if gene_ids[i] in selected_genes]
                       for s in range(len(offsets) - 1)]
    links = []
    for match, (query_set, target_set) in enumerate(zip(cols["querySet"], cols["targetSet"])):
        for query in selected_by_set[query_set]:
            for target in selected_by_set[target_set]:
                if ranks[query] >= ranks[target]:
                    continue
                qid, tid = gene_ids[query], gene_ids[target]
                links.append({"uid": "factorised:" + json.dumps([qid, tid], separators=(",", ":")),
                              "query": {"uid": qid}, "target": {"uid": tid},
                              "identity": cols["identity"][match], "similarity": cols["similarity"][match]})
    groups = []
    for original_group in figure["data"]["groups"]:
        group = copy.deepcopy(original_group)
        group["genes"] = [uid for uid in group["genes"] if uid in selected_genes]
        if group["genes"]:
            # The source palette spans 199 groups; neighbouring selected groups
            # are almost identical in colour. Recolour this small subset only.
            group["colour"] = GROUP_COLOURS[len(groups) % len(GROUP_COLOURS)]
            groups.append(group)
    fixture = {"clusters": clusters, "links": links, "groups": groups,
               "config": {"updateGroups": False}}
    OUTPUT.write_text(json.dumps(fixture, indent=2, ensure_ascii=False) + "\n")
    print(f"Wrote {OUTPUT}: {len(clusters)} clusters, {len(selected_genes)} genes, "
          f"{sum(len(gene.get('domains', [])) for c in clusters for l in c['loci'] for gene in l['genes'])} domains, "
          f"{len(links)} original matches, {len(groups)} groups")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
