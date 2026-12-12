/** Makes a user-supplied title safe to use as a file name. */
export function safeName(title: string, fallback: string): string {
  return title.replace(/[/\\:\0]/g, "_").replace(/^\.+/, "").trim().slice(0, 60) || fallback;
}
