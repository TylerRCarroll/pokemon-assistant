/**
 * Copy text to the clipboard, or save it as a file where the clipboard isn't available
 * (insecure origins, some Android webviews, a denied permission). Says which one happened.
 */
export async function copyOrSave(text: string, filename: string): Promise<'copied' | 'saved'> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
    // a stalled permission prompt shouldn't leave the button hanging
    await Promise.race([navigator.clipboard.writeText(text), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2000))]);
    return 'copied';
  } catch {
    saveText(text, filename);
    return 'saved';
  }
}

export function saveText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
