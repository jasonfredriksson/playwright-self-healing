/**
 * Build Playwright selector strings for HealablePage shorthand methods.
 *
 * RegExp values are preserved with their flags so locators such as
 * getByRole('button', { name: /sign in/i }) stay case-insensitive.
 */

function quoteSelectorValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function buildRoleSelector(
  role: string,
  options?: { name?: string | RegExp; exact?: boolean }
): string {
  let selector = `role=${role}`;
  if (options?.name === undefined || options.name === '') {
    return selector;
  }

  if (options.name instanceof RegExp) {
    selector += `[name=${options.name.toString()}]`;
    return selector;
  }

  const exactSuffix = options.exact ? 's' : '';
  selector += `[name=${quoteSelectorValue(options.name)}${exactSuffix}]`;
  return selector;
}

export function buildTextSelector(text: string | RegExp, options?: { exact?: boolean }): string {
  if (text instanceof RegExp) {
    return `text=${text.toString()}`;
  }
  return options?.exact ? `text=${quoteSelectorValue(text)}` : `text=${text}`;
}

export function buildLabelSelector(label: string | RegExp): string {
  if (label instanceof RegExp) {
    return `label=${label.toString()}`;
  }
  return `label=${label}`;
}

export function buildPlaceholderSelector(placeholder: string | RegExp): string {
  if (placeholder instanceof RegExp) {
    return `[placeholder=${placeholder.toString()}]`;
  }
  return `[placeholder=${quoteSelectorValue(placeholder)}]`;
}
