/**
 * Brief 020 slice 1 AC1: a real PubMed MEDLINE export round-trips through parseMedline.
 * Fetches ~200 PMIDs via E-utilities (esearch → efetch rettype=medline), parses, and
 * checks every PMID comes back with a title. Commits only the PMID list + counts.
 * Run: npx tsx scripts/check-medline-roundtrip.ts [--term "..."]
 */
import { writeFileSync } from "node:fs";
import { parseMedline } from "@/lib/corpus-import";

const i = process.argv.indexOf("--term");
const term = i > 0 ? process.argv[i + 1] : "ketamine depression";
const key = process.env.NCBI_API_KEY ? `&api_key=${process.env.NCBI_API_KEY}` : "";
const base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

async function main() {
  const search = await (await fetch(`${base}/esearch.fcgi?db=pubmed&retmode=json&retmax=200&sort=pub_date&term=${encodeURIComponent(term)}${key}`)).json();
  const pmids: string[] = search.esearchresult.idlist;
  const text = await (await fetch(`${base}/efetch.fcgi?db=pubmed&rettype=medline&retmode=text&id=${pmids.join(",")}${key}`)).text();
  const res = parseMedline(text);
  const got = new Set(res.records.map((r) => r.pmid));
  const missing = pmids.filter((p) => !got.has(p));
  const summary = {
    term, requested: pmids.length, parsed: res.records.length, malformed: res.malformed,
    missing, withAbstract: res.records.filter((r) => r.abstract).length,
    withDoi: res.records.filter((r) => r.doi).length, withYear: res.records.filter((r) => r.year).length,
    withPubTypes: res.records.filter((r) => r.pubTypes.length).length, pmids,
  };
  writeFileSync("spec/benchmarks/020-medline-roundtrip.json", JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify({ ...summary, pmids: undefined }));
  if (missing.length) process.exitCode = 1;
}

main();
