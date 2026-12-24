/** `to` + the channel name in PascalCase: `toMail`, `toPush`, `toInApp` for `in-app`. */
export function renderMethod(channel: string): string {
  const pascal = channel
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');

  return `to${pascal}`;
}
