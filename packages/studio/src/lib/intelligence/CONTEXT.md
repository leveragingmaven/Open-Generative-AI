# Creator OS knowledge selection

## Inputs

Start with the signed-in account's current Hub pack in [pack ingestion](creatorOsKnowledgePackService.js). Use [integration notes](../../../../../docs/MAVENSYNC_INTEGRATION.md) for background and [pack structure](KnowledgePack.js) for fields.

## Process

1. Compare the source pack version, domain content and selected offer with the normalized pack.
2. Trace the request's intent and explicit domains through [selection](KnowledgeContextRouter.js) and [identity assembly](ContextCompiler.js). Distinguish absent source data from a domain intentionally omitted for this request.
3. Inspect the [execution endpoint](../../../../../src/lib/creativeExecuteServiceEndpoint.js) and [provider input](ExecutionPromptMaterializer.js) for capacity errors. Surface failures. Never silently trim, summarize or substitute required intelligence.

## Outputs

The execution request receives the selected context. Full approved Foundations remain retrievable through authorized Hub access. Do not write a derived selection back as customer truth.

## Check

Use the [pack](creatorOsKnowledgePackService.test.js), [routing](KnowledgeContextRouter.test.js) and [materialization](ExecutionPromptMaterializer.test.js) cases. Compare required language and ending markers in the assembled input and check rejection when it cannot fit.
