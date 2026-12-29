/** What a part's headers say, as the parser reads them. */
export interface PartHeaders {
  /** The Content-Disposition type, lowercased (`'form-data'`); undefined without the header. */
  disposition: string | undefined;
  /** The `name` parameter; undefined when absent. */
  name: string | undefined;
  /** The `filename` parameter; undefined when absent (a text field), '' when empty. */
  filename: string | undefined;
  /** The Content-Type header as sent; undefined without one. */
  contentType: string | undefined;
}

/** What the parser hands its reader, one at a time. */
export type ParserEvent =
  | { type: 'part'; headers: PartHeaders }
  | { type: 'data'; bytes: Uint8Array }
  | { type: 'end' }
  | { type: 'done' };
