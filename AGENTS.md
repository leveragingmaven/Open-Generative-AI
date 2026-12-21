# Creator OS

Creator OS consumes approved MavenSync Hub Foundations. Keep domain selection separate from canonical storage.

## Trace missing or conflicting context

For inputs, outputs and checks see the [knowledge selection contract](packages/studio/src/lib/intelligence/CONTEXT.md).

1. Inspect [pack ingestion](packages/studio/src/lib/intelligence/creatorOsKnowledgePackService.js) at `normalizeHubKnowledgePack`.
2. Follow [domain selection](packages/studio/src/lib/intelligence/KnowledgeContextRouter.js) at `select`, then [identity assembly](packages/studio/src/lib/intelligence/ContextCompiler.js) at `compileIdentityContext`.
3. For provider capacity inspect the [execution endpoint](src/lib/creativeExecuteServiceEndpoint.js) and [prompt materializer](packages/studio/src/lib/intelligence/ExecutionPromptMaterializer.js).
4. Check [pack fixtures](packages/studio/src/lib/intelligence/creatorOsKnowledgePackService.test.js). If input is missing upstream, trace Hub's `server/creator-os-knowledge-pack.ts`.

## Other routes

- Publishing handoff → [asset library](packages/studio/src/components/AssetLibraryStudio.jsx) and [persisted drafts](packages/studio/src/lib/publishing/PersistentPublishingCenter.js).
- Carousel jobs → [worker](src/lib/motionCarouselWorker.js) and [worker tests](src/lib/motionCarouselWorker.test.js).
- Background → MavenHQ `04_Projects/P-02.md` and [integration notes](docs/MAVENSYNC_INTEGRATION.md).

## Source and scope

Verify `leveragingmaven/Open-Generative-AI` branch `feature/campaign-loading-diagnostics` before edits.
Production pushes can deploy automatically. Check [build inputs](Dockerfile) and current source first.
[Build history](BUILD_STATUS.md) and [upstream project notes](project_knowledge.md) are background evidence.
Respect nested dependency instructions within their directories. Use MavenHQ `06_Reference/SKILLS.md` only for relevant methodology.
