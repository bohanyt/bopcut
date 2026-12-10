# Actions System

Actions are the trigger layer for user-initiated operations. They connect keyboard shortcuts, UI buttons, and context menus to editor functionality.

## Adding a New Action

### 1. Define the action — `apps/web/src/actions/definitions.ts`

Add an entry to the `ACTIONS` object. Its description is the English text the Shortcuts dialog shows, so first add `shortcuts.action.my-action` to `apps/web/src/i18n/en.ts` and `id.ts`:

```typescript
"my-action": {
    description: en["shortcuts.action.my-action"],
    category: "editing",           // playback | navigation | editing | selection | history | timeline | controls
    args: { someValue: "number" }, // optional, only if it takes args
},
```

A default key goes in `ACTION_DEFAULT_SHORTCUTS` in the same file:

```typescript
["my-action", ["ctrl+m"]],
```

**If your shortcut uses a special key** (not a letter/digit), check `getPressedKey` in `apps/web/src/actions/keybindings-store.ts` and add a case if it's missing:

```typescript
if (key === "escape") return "escape";
```

**If your action has a default key**, also add a keybindings migration so existing users get it (keybindings are persisted in localStorage — new defaults only apply to fresh installs):

1. Create `apps/web/src/actions/keybindings/migrations/vN-to-vN+1.ts`:

```typescript
export function vNToVN1({ state }: { state: unknown }): unknown {
    const s = state as { keybindings: Record<string, string>; isCustomized: boolean };
    const keybindings = { ...s.keybindings };
    if (!keybindings["my-key"]) {
        keybindings["my-key"] = "my-action";
    }
    return { ...s, keybindings };
}
```

2. Register it in `apps/web/src/actions/keybindings/migrations/index.ts` and bump `CURRENT_VERSION`.

### 2. Register the handler — `apps/web/src/actions/use-editor-actions.ts`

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
