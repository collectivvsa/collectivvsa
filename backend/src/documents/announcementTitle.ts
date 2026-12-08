// Once a document is sealed, its feed announcement quotes the sealed title instead of the plain one.
import type { Pool, PoolClient } from 'pg';

export const DOCUMENT_SHARED_PREFIX = 'New document shared: ';

interface Keys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}

export async function quoteDocumentTitleSealed(
  client: Pool | PoolClient,
  initiativeId: string,
  km: Keys,
  dek: string,
  documentId: string,
  titleSealed: string,
): Promise<void> {
  const { rows } = await client.query<{ id: string; content_enc: Buffer | null; meta_enc: Buffer }>(
    `select id, content_enc, meta_enc from posts
      where initiative_id = $1 and meta_enc is not null and author_type = 'organizer' and type = 'update'`,
    [initiativeId],
  );
  for (const p of rows) {
    const meta = await km.unwrapDek(dek, p.meta_enc).then((raw) => JSON.parse(raw) as { documentRef?: { id: string; title: string; titleSealed?: true } | null }).catch(() => null);
    if (!meta?.documentRef || meta.documentRef.id !== documentId || meta.documentRef.titleSealed) continue;
    meta.documentRef = { ...meta.documentRef, title: titleSealed, titleSealed: true };
    const content = p.content_enc ? await km.unwrapDek(dek, p.content_enc) : null;
    const quoted = content !== null && content.startsWith(DOCUMENT_SHARED_PREFIX) ? `${DOCUMENT_SHARED_PREFIX}${titleSealed}` : content;
    await client.query('update posts set content_enc = $2, meta_enc = $3 where id = $1', [
      p.id,
      quoted === null ? p.content_enc : await km.wrapDek(dek, quoted),
      await km.wrapDek(dek, JSON.stringify(meta)),
    ]);
  }
}
