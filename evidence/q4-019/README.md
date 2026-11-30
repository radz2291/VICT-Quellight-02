# Q4-019 release receipt

The approved eight-file Quellight speaking identity went live on 30 November 2026 MYT. The production alias resolves to the production deployment below. Health and readiness returned HTTP 200, and anonymous app bootstrap returned HTTP 401. An authenticated chat in the existing synthetic smoke room completed and reopened with the exact reply after reload. [Quellight](https://quellight.com)

| Release role | Source commit | Vercel deployment |
| --- | --- | --- |
| Previous production and rollback | `14b6ccaf6f409eac3e041dc3d9abd0bb9f875344` | `dpl_HVrTEjc5Lt3QB1C3CrZ3naQAh6wU` |
| Paired baseline Preview | `14b6ccaf6f409eac3e041dc3d9abd0bb9f875344` | `dpl_E5U4XgcGqKRVUZ99CKdZ4FB8uf23` |
| Verified candidate Preview | `7f099818773aa07b2ba96e04954b5c497fab92cf` | `dpl_9o99fKiqKDRyKeZPPmfgdYG8TxD9` |
| Current production | `7f099818773aa07b2ba96e04954b5c497fab92cf` | `dpl_GSNS1KvXvGhamR6XGGdEQmQVFKJF` |

[Previous source](https://github.com/radz2291/VICT-Quellight-02/commit/14b6ccaf6f409eac3e041dc3d9abd0bb9f875344) · [Promoted source](https://github.com/radz2291/VICT-Quellight-02/commit/7f099818773aa07b2ba96e04954b5c497fab92cf) · [Protected candidate Preview](https://quellight-vhost019-h1fvao6q9-radziamin91-gmailcoms-projects.vercel.app)

## Release verification

- Before branching, Vercel reported the previous deployment attached to `quellight.com`, source `14b6cca`, writer epoch 2, and prebuilt manifest SHA-256 `3061f8e6e9396e5a8396707920ddbebab6b35a7490b0b5ed65cae8938bb7e54a`. The candidate's sole parent is that source. The source comparison found zero changes in the application UI, routes, native memory implementation, Desk implementation, runtime configuration, migrations, installed archive pins, or lockfile.
- The independent browser pass used the same authenticated synthetic room and saved data on both protected Vercel Previews. Each build passed 21 desktop checks at 1440 × 1000 and 21 touch-emulated phone checks at 390 × 844. All 11 paired screenshots were byte-identical. Checks covered shared navigation, Desk gallery, saved editor and Markdown preview, body search, attention and archive filters, Room method, draft return, and Memory access. The browser Memory check covered its empty state and an authenticated inspection response. The provider smoke separately exercised the completed turn and its selected Desk context.
- The protected candidate and the protected production stage built on Vercel with Node `22.23.5`. Both filesystem manifests matched at SHA-256 `e40f52a1f572f07247f1f8b1d575870f89da535796c90a2cabbdcda279fc6ff6`, including file bytes and symbolic link targets. Both client manifests matched at `e37405ac6fd7710bedbd68dda607cc4c26a71b8e7d250069b68f955ef36f6b75`. The build scan checked all 38 static entries for persona content and found the selected text only in server outputs. The production stage was built with `--skip-domain` and promoted by deployment ID after those matches and the Preview checks.
- The release uses the exact Original Quellight file order and private bytes. The installer verifies all eight sources and the retained `EDITING.md` before assembly. The 30,489-byte assembly SHA-256 is `23adc723ab5a8d25dcc1371e2a70df248c4f6db1eb9c141df58f5c2ca8b77254`. Vercel received the verified assembly through a private, deployment-specific build input. The release source retains only the manifest and loader. [Approved manifest](https://github.com/radz2291/VICT-Quellight-02/blob/7f099818773aa07b2ba96e04954b5c497fab92cf/src/lib/server/prompts/persona-selection.json)
- Svelte reported zero errors and warnings. All 30 application tests passed, and the separate Linux generated-handler check passed. The first local Linux build hit host disk exhaustion. The promoted artifact was qualified with the two matching remote builds.

## Actual GLM-5.3-Flash requests

The provider SDK reported the serialized request body after dispatch. For each synthetic smoke turn, the server counted exactly one copy of the approved identity at the beginning of system instructions and recorded the approved digest, room-purpose block, response-guidance block, Desk context, and 11 tools. The Preview's live reply used all three seeded facts. The selected Desk revision matched and the saved card was preserved. The Preview confirmed native-default Observer and Reflector and current-room recall. It also reopened the exact reply and received an authenticated Memory inspection response.

| Observation | Protected Preview | Production |
| --- | ---: | ---: |
| Provider requests for the smoke turn | 1 | 1 |
| Serialized request size | 43,843 bytes | 47,259 bytes |
| Provider SDK response wait | 1,081 ms | 917 ms |
| Reported input tokens | 9,937 | 11,017 |
| Reported output tokens | 94 | 61 |
| Browser/API completion | 6,815 ms from Preview send | Reply seen within 7,347 ms of click and persisted after reload |

The production turn was also verified as settled in a read-only database query. The ordinary release path did not modify owner settings. Writer epoch 2 and the enabled, owner-scoped scheduler at `https://quellight.com` were confirmed after promotion. The checks exercised current memory policy and Desk behavior without enabling 4A room learning. Timings and usage are individual smoke observations.

## Rollback

Vercel reports the previous deployment `dpl_HVrTEjc5Lt3QB1C3CrZ3naQAh6wU` as READY. It served successfully immediately before promotion at the same writer epoch 2. It remains the rollback target for this identity-only release. No database or scheduler migration is required to return to it.
