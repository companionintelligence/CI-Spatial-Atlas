/**
 * Escape, and Android's Back, close the dialog on top and leave the one behind it open. React hands the `cancel` event of
 * a dialog to the components around it too, although in the page the event stays with its own dialog.
 */
import { expect, it, vi } from 'vitest';
import { MemoryDialog } from '../src/ui/MemoryDialog.js';
import { all, mount, type Node } from './mount.js';

/** What React does with a `cancel` event of `target`: every dialog around it hears of it, the nearest first. */
function cancel(target: Node, ...around: Node[]) {
  const preventDefault = vi.fn();
  for (const currentTarget of around) currentTarget.props.onCancel({ target, currentTarget, preventDefault });
  return preventDefault;
}

it('closes only the dialog on top', () => {
  const closeOuter = vi.fn();
  const closeInner = vi.fn();
  const { page, unmount } = mount(
    <MemoryDialog title="Companion Memory" onClose={closeOuter}>
      <MemoryDialog title="Keep your work here?" onClose={closeInner}>Your work</MemoryDialog>
    </MemoryDialog>);
  const [outer, inner] = all(page, 'dialog') as [Node, Node];

  cancel(inner, inner, outer);
  expect(closeInner).toHaveBeenCalledOnce();
  expect(closeOuter).not.toHaveBeenCalled();

  cancel(outer, outer);
  expect(closeOuter).toHaveBeenCalledOnce();
  unmount();
});

it('keeps both open while the one on top is busy', () => {
  const close = vi.fn();
  const { page, unmount } = mount(
    <MemoryDialog title="Companion Memory" onClose={close}>
      <MemoryDialog title="Keep your work here?" busy onClose={close}>Deleting…</MemoryDialog>
    </MemoryDialog>);
  const [outer, inner] = all(page, 'dialog') as [Node, Node];
  expect(cancel(inner, inner, outer)).toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  unmount();
});

it('stays open when somebody closes a file picker without a choice', () => {
  const close = vi.fn();
  const { page, unmount } = mount(<MemoryDialog title="Files" onClose={close}><input type="file"/></MemoryDialog>);
  cancel(all(page, 'input')[0]!, all(page, 'dialog')[0]!);
  expect(close).not.toHaveBeenCalled();
  unmount();
});
