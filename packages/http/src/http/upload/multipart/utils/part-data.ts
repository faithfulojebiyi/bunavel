import type { MultipartParser } from '../multipart-parser';

/** An event inside a part. */
export type PartEvent = { type: 'data'; bytes: Uint8Array } | { type: 'end' };

/**
 * The next event inside a part: its data, or its end. A new part or the body's end can only come
 * after the part's end, so either means the end was read elsewhere: the upload stops (500)
 * rather than skipping a part or waiting forever.
 */
export async function partData(parser: MultipartParser): Promise<PartEvent> {
  const event = await parser.next();

  if (event.type === 'data' || event.type === 'end') return event;

  return parser.fail(
    new Error(`A multipart part was read out of turn ('${event.type}' before its end)`),
  );
}
