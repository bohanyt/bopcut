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

**If your action has a default key**, also add a keybindings migration so existing users get it (keybindings are persisted in localStorage — new defaults only apply to fresh installs):

1. Create `apps/web/src/actions/keybindings/migrations/vN-to-vN+1.ts`:

```typescript
import { getPersistedKeybindingsState } from "../persisted-state";

export function vNToVN1({ state }: { state: unknown }): unknown {
    const previous = getPersistedKeybindingsState({ state });
    if (!previous) return state;
    const keybindings = { ...previous.keybindings };
    // Only on a key the person has not put on another action.
    if (!keybindings["ctrl+m"]) keybindings["ctrl+m"] = "my-action";
    return { ...previous, keybindings };
}
```

`v17-to-v18.ts` is a real one.

2. Add it to the `migrations` map in `apps/web/src/actions/keybindings/migrations/index.ts` under the version it starts from (for example `18: v18ToV19`), and bump `CURRENT_VERSION`.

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
