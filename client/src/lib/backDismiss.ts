/**
 * Android's back button closes whatever is open on top of the screen before it
 * leaves the screen: a sheet, a dialog, a menu.
 *
 * Every Radix layer (Dialog, Sheet, AlertDialog, DropdownMenu, Popover,
 * Select) and every vaul Drawer is in the page while open, marked
 * data-state="open", and closes on Escape, topmost layer first. So back looks
 * for one and presses Escape for it; no sheet has to sign up for this.
 *
 * An overlay of our own that closes on Escape can join in by carrying a
 * data-back-dismiss attribute while it is open.
 */
const OPEN_LAYER = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  "[data-back-dismiss]",
].join(",")

/** Closes the top open layer, if there is one. True when back was used up. */
export function dismissTopLayer(): boolean {
  if (!document.querySelector(OPEN_LAYER)) return false
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }))
  return true
}
