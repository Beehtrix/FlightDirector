/**
 * `text` without any of `chars` at either end, in one pass from each end. A regex such as
 * /^-+|-+$/ does the same but is quadratic on a long run of `chars` that is not at the end.
 */
export function trimChars(text: string, chars: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text.charAt(start))) start++;
  while (end > start && chars.includes(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}
