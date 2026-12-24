/** An email to the people who run Atlas, about a story that somebody shared with a link. */
export function reportStoryHref(story: string, page = window.location.href): string {
  let address = story;
  try { address = new URL(story, page).href; } catch { /* Send what the link held. */ }
  const body = `Story: ${address}\n\nWhat is wrong with it:\n`;
  return `mailto:hello@ci.computer?subject=${encodeURIComponent('Report a story in Atlas')}&body=${encodeURIComponent(body)}`;
}
