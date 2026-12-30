/**
 * Loading a part of the page. After a deploy an open page asks for files that no longer exist, and a reload brings the
 * new ones. Once: the mark of a part stays until that part loads, so a part that stays broken shows the error page.
 * Each part has its own: another one that loads fine after the reload must not allow the next reload.
 */
export class PartNotLoaded extends Error {
  constructor(cause: unknown) {
    super('A part of the page could not be loaded', { cause });
    this.name = 'PartNotLoaded';
  }
}

/** A reload would take away what somebody typed. */
const isTyping = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('form input, form textarea')].some(
    (field) => field.value.trim() !== '',
  );

/** Without an answer the reload would leave the browser's own offline page. */
const serverAnswers = () =>
  fetch('/version.json', { cache: 'no-store' }).then(
    (response) => response.ok,
    () => false,
  );

export async function loadPart<T>(
  name: string,
  load: () => Promise<T>,
  reload = () => window.location.reload(),
): Promise<T> {
  const mark = `subtext:reloaded:${name}`;
  try {
    const part = await load();
    sessionStorage.removeItem(mark);
    return part;
  } catch (error) {
    if (!sessionStorage.getItem(mark) && (await serverAnswers()) && !isTyping()) {
      sessionStorage.setItem(mark, '1');
      reload();
      // The page is going away: it keeps showing that it loads.
      return new Promise<T>(() => {});
    }
    throw new PartNotLoaded(error);
  }
}
