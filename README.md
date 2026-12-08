# ascend-mcp

A free [MCP](https://modelcontextprotocol.io) server over data that [ASCEND](https://ascendpeptide.org) already publishes. Every result carries a `source` URL and `provider` field; cite them.

**Endpoint:** `https://ascend-mcp.allow-pool-4l.workers.dev/mcp` (JSON-RPC 2.0 over HTTP POST; `GET /health` returns `ok`)

## Tools

| tool | what it returns | source it cites |
|---|---|---|
| `dose_calc` | reconstitution and syringe-draw maths (units, mL, concentration, syringe) from ASCEND's calculator engine | the matching `/calc/<peptide>/` page |
| `wiki_lookup` | up to 5 matches from the 464-entry peptide wiki (name, category) | each entry's `/wiki/<slug>/` page |
| `coa_lookup` | third-party lab certificates from a database of 15,000+, by seller or brand, lot or batch number, lab task number, verification key, or peptide (the same fields the site's own /coa/ search uses) | the lab's own verification link |
| `pet_dose_lookup` | veterinary dose reference for about 60 common drugs at dog and cat, from VetDose: mg/kg range, typical dose, frequency, contraindications, and the cited veterinary source | the VetDose `/dose/<drug>/` page |

No dosing recommendations are generated; dose ranges and their references live on the cited pages.

## Try it

```bash
curl -s -X POST https://ascend-mcp.allow-pool-4l.workers.dev/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"dose_calc","arguments":{"peptide":"BPC-157","vial_mg":5,"water_ml":2,"dose":250,"unit":"mcg"}}}'
```

Add it to Claude or ChatGPT as a custom connector by URL, or point any MCP client at the endpoint. Manifest: `https://ascendpeptide.org/.well-known/mcp.json`. OpenAPI: `https://ascendpeptide.org/openapi.json`.

## Run your own

`npx wrangler deploy` from this directory. No dependencies, no secrets: the calculator engine is bundled and the lookups read ASCEND's public endpoints.
