# Masterlist resident import (server)

Reads an uploaded resident list (CSV, XLSX, XLS or PDF), checks every row
and saves the ones an admin approves to the masterlist. The app
(`maslogCare/src/features/masterList/import`) only shows what this sends
back.

## Endpoints

All under `/api/admin/master-residents/import`, admin only
(`routes/masterResidentRoutes.js`, `controllers/masterResidentImportController.js`).

| Method and path | Does |
|---|---|
| `POST /preview` | Parses the file in memory (multer memory storage) and stores a preview. Answers with the first stage: `pickSheet`, `needsColumns` or `review`. |
| `POST /:previewId/review` | Re-runs the checks with the admin's answers: `sheet`, `overrides`, `dateOrder`, `decisions`. |
| `GET /:previewId/status` | `{ status, done, total }` while saving. |
| `POST /:previewId/commit` | Saves. Body `{ version, decisions }`. 201 with the result, or 200 with the stored copy when it was already saved. |
| `DELETE /:previewId` | Deletes the preview at once. |

Errors: 410 `IMPORT_PREVIEW_EXPIRED`, 409 `IMPORT_OUT_OF_DATE` (stale
version, or a save already running), 400 with a file `reason` on upload.

## Pipeline

Pure functions in this folder (`pipeline.js` lists the order):

1. `parseFile.js` and `pdfTable.js`: file to sheets of cells. Nothing is
   written to disk.
2. `headers.js`: finds the header row and matches columns to fields by name.
3. `rows.js`, `names.js`, `values.js`, `text.js`: clean each value and list
   the issues that stop a row being added.
4. `dates.js`: decides month first or day first for the whole column.
5. `dedupe.js` and `matchKeys.js`: repeats inside the file, then exact and
   possible matches against active and inactive residents (soft-deleted
   ones are ignored).
6. `reviewShape.js`: the response the app renders.

Limits and defaults are all in `config.js` (5 MB, 7,000 rows, 30-minute
preview, month first, 500 rows per insert chunk).

## Saving

`../masterResidentImport.js` claims the preview, runs the whole pipeline
again against the database as it is now, and inserts in one transaction.
Rows that turned into duplicates since Review are left out and returned as
`newlyFound`. Each saved resident gets `source: "import"`, an
`importBatchId` (`IMP-` plus 12 hex digits), `importedBy`, `importedAt` and
`importFileName` (the file name is kept on the records, never in the audit log).
The masterlist list endpoint filters by `importBatchId`.

A retried commit gets the stored result (counts and row numbers only), so a
lost answer never adds anyone twice.

## Privacy

- The preview (`models/MasterImportPreview.js`) holds residents' personal
  data. It expires 30 minutes after the last action (TTL index) and is
  deleted on discard. The original file is never kept.
- Only the admin who uploaded a file can read, change, save or discard its
  preview.
- The audit entry (`MASTER_RESIDENTS_IMPORTED`) records the actor, counts
  and batch id. No names, birth dates, row contents or file name.

## Tests

- `npm run test:unit`: `tests/unit/masterlistImport*.test.js` cover parsing,
  headers, dates, values, matching and the pipeline.
- `npm run test:integration`: `tests/integration/masterResidentImport.test.js`
  runs the endpoints end to end on an in-memory replica set.
- Fixtures use invented people only.
