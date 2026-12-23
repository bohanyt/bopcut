# Actions System

Actions are the trigger layer for user-initiated operations. They connect keyboard shortcuts, UI buttons, and context menus to editor functionality.

## Adding a New Action

### 1. Define the action — `apps/web/src/actions/definitions.ts`

Add an entry to the `ACTIONS` object. The Shortcuts dialog shows `t("shortcuts.action.<id>")` in the UI language, so first add `shortcuts.action.my-action` to `apps/web/src/i18n/en.ts` and `id.ts` (`id.ts` must have every key `en.ts` has). The entry's `description` is the English text:

```typescript
"my-action": {
    description: en["shortcuts.action.my-action"],
    category: "editing",           // playback | navigation | editing | selection | history | timeline | controls | assets
    args: { someValue: "number" }, // optional, only if it takes args
},
```

A default key goes in `ACTION_DEFAULT_SHORTCUTS` in the same file:

```typescript
["my-action", ["ctrl+m"]],
```

**If your shortcut uses a key that is not a letter or digit**, it must be in `KEYS` in `apps/web/src/actions/keybinding.ts`. When the browser's `event.key` for it has another name, map it in `getPressedKey` in `apps/web/src/actions/keybindings-store.ts`, as the arrows are:

```typescript
if (raw === "arrowup") return "up";
```

**If your action has a default key**, nothing else is needed: existing users get it too. Since version 19 the store saves only each person's changes to the defaults (`apps/web/src/actions/keybindings/overrides.ts`): keys they gave an action, and default keys they took off. A new default reaches everyone, except where the person already put that key on another action. Two things follow from this:

- A new default key for an action the person moved to their own key gives that action a second key.
- Taking a key off is saved with the action it had. Renaming an action's id turns those keys back on and drops the person's own keys for the old id, so a rename needs a migration of the saved changes. A key taken off a default that is later removed stays in the changes, which is harmless.

**Editor styles have their own keys** (`apps/web/src/actions/keybindings/style-shortcuts.ts`): each style lists tools with the keys that app gives them. A listed tool gets only those keys, a key bopcut gives another tool goes to the listed one, and every other tool keeps bopcut's keys. A person's own changes are made against the style in use and stay on top in every style. A tool the style does not list keeps bopcut's key even where that app gives the key another tool (in Premiere Pro, Ctrl+D still duplicates). A tool with a key in bopcut must keep one in every style, and a style may not use keys the browser keeps for itself; the tests check both.

A style can also bring that app's tools. Premiere Pro's ripple trims (Q, W) and Ripple Delete (Shift+Delete, Alt+Backspace) are `ripple-trim-left`, `ripple-trim-right` and `ripple-delete-selected`. They always ripple, whatever the ripple editing toggle says (`editor.command.withRipple`), and later clips move back on the same track only: bopcut has no sync lock. CapCut's Delete left and Delete right (Q, W) close the gap on Main, unless the person turned that off in a project that does it by itself. With nothing selected, the ripple trims act on the clips under the playhead, as Premiere's targeted tracks do. bopcut's own style gives them no keys, but its Shift+Delete (`cut-marked-range`) ripple deletes the selection when no In and Out are marked.

Roll, Slip and Slide are tools (`roll-tool`, `slip-tool`, `slide-tool`; `pointer-tool` or Escape leaves them). In Premiere Pro's style they are on N, Y and U as there, which moves the keyframe lanes from U to Shift+U. In the other styles N and U keep snapping and the keyframe lanes, so Roll is Shift+N and Slide Shift+U. In CapCut's style A is `pointer-tool` (Select mode there), and V switches the selected clips off. With one on and a clip selected, or with a cut picked, the arrows move that instead of the playhead (`timeline/fine-trim-nudge.ts`, asked before the bindings in `use-keybindings.ts`).

While the angles of a multicam clip are open by the preview, 1 to 9 choose an angle, with Alt for the whole piece (`multicam/choose-angle.ts`, asked before the bindings in `use-keybindings.ts` too). They are no actions: one key has one action, and 1, 2 and 3 are those of an open 3D scene. The Shortcuts dialog lists them as fixed.

The keys for an open 3D scene (`scene3d-move`, `scene3d-turn`, `scene3d-scale`, `scene3d-frame`, `scene3d-free-view`) have their handlers in `preview/components/scene3d-bar.tsx`, which is there only while such a scene is open: anywhere else they do nothing.

A keybindings migration (`apps/web/src/actions/keybindings/migrations/`) is only for changing what people saved. Never change `V18_DEFAULTS`, which version 19's migration compares saved sets with. A new default key goes into `ADDED_AFTER_18` in `apps/web/src/actions/keybindings/__tests__/overrides.test.ts` and `persistence.test.ts`: the test "the defaults are version 18's and the keys added since" checks the defaults against them, and the read-back tests expect the new keys on top of every saved set that has them free.

### 2. Register the handler — `apps/web/src/actions/use-editor-actions.ts`

`useActionHandler` comes from `@/actions/use-action-handler`.

```typescript
useActionHandler(
    "my-action",
    () => {
        editor.timeline.doSomething();
    },
    undefined, // isActive: MutableRefObject<boolean> | boolean | undefined
);
```

### 3. Register arg types (if needed) — `apps/web/src/actions/types.ts`

Only required if your action accepts arguments:

```typescript
export type TActionArgsMap = {
    // ...existing actions...
    "my-action": { someValue: number } | undefined; // | undefined = optional args
};
```

An action whose arguments are required (no `| undefined`) also goes in `ACTIONS_REQUIRING_ARGS` in `definitions.ts`. No key can start it, so it has no default key and is not in the Shortcuts dialog.

## Invoking Actions

Use `invokeAction` for any user-triggered operation (buttons, context menus, etc.):

```typescript
import { invokeAction } from "@/actions";

invokeAction("my-action");
invokeAction("seek-forward", { seconds: 5 });
```

Avoid calling `editor.xxx()` directly from UI components — that bypasses the action layer (toasts, validation feedback, keybinding support).

## The `isActive` parameter

The third argument to `useActionHandler` controls when the handler is active:

- `undefined` — always active
- `true` / `false` — statically enabled/disabled
- `MutableRefObject<boolean>` — reactive, toggled at runtime (e.g. only active when a panel is focused)
