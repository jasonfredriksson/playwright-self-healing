/**
 * Locator descriptors for HealablePage shorthand methods.
 *
 * Runtime queries use Playwright's native getBy* APIs. Canonical keys are
 * stored with snapshots so a locator can be healed later. The older
 * `build*Selector` helpers remain exported for compatibility and now emit
 * keys rather than synthetic CSS that Playwright cannot query.
 */

import type { Locator, Page } from '@playwright/test';
import type { LocatorFactory, LocatorScope } from './types';

export interface LocatorDescriptor {
  key: string;
  create: LocatorFactory;
}

function serializeText(value: string | RegExp): string {
  return value instanceof RegExp ? value.toString() : JSON.stringify(value);
}

function scopeGetByRole(
  scope: LocatorScope,
  role: Parameters<Page['getByRole']>[0],
  options?: Parameters<Page['getByRole']>[1]
): Locator {
  return scope.getByRole(role, options);
}

export function describeLocator(selector: string): LocatorDescriptor {
  return {
    key: selector,
    create: (scope) => scope.locator(selector),
  };
}

export function describeRole(
  role: Parameters<Page['getByRole']>[0],
  options?: Parameters<Page['getByRole']>[1]
): LocatorDescriptor {
  const name = options?.name !== undefined ? `, name=${serializeText(options.name)}` : '';
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByRole(${JSON.stringify(role)}${name}${exact})`,
    create: (scope) => scopeGetByRole(scope, role, options),
  };
}

export function describeText(
  text: string | RegExp,
  options?: { exact?: boolean }
): LocatorDescriptor {
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByText(${serializeText(text)}${exact})`,
    create: (scope) => scope.getByText(text, options),
  };
}

export function describeLabel(
  label: string | RegExp,
  options?: { exact?: boolean }
): LocatorDescriptor {
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByLabel(${serializeText(label)}${exact})`,
    create: (scope) => scope.getByLabel(label, options),
  };
}

export function describePlaceholder(
  placeholder: string | RegExp,
  options?: { exact?: boolean }
): LocatorDescriptor {
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByPlaceholder(${serializeText(placeholder)}${exact})`,
    create: (scope) => scope.getByPlaceholder(placeholder, options),
  };
}

export function describeTestId(testId: string | RegExp): LocatorDescriptor {
  return {
    key: `getByTestId(${serializeText(testId)})`,
    create: (scope) => scope.getByTestId(testId),
  };
}

export function describeAltText(
  text: string | RegExp,
  options?: { exact?: boolean }
): LocatorDescriptor {
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByAltText(${serializeText(text)}${exact})`,
    create: (scope) => scope.getByAltText(text, options),
  };
}

export function describeTitle(
  text: string | RegExp,
  options?: { exact?: boolean }
): LocatorDescriptor {
  const exact = options?.exact ? ', exact=true' : '';
  return {
    key: `getByTitle(${serializeText(text)}${exact})`,
    create: (scope) => scope.getByTitle(text, options),
  };
}

export function chainDescriptor(
  parent: LocatorDescriptor,
  child: LocatorDescriptor
): LocatorDescriptor {
  return {
    key: `${parent.key} >> ${child.key}`,
    create: (scope) => child.create(parent.create(scope) as unknown as LocatorScope),
  };
}

/**
 * Compatibility helpers. These return canonical snapshot keys, not CSS.
 * Prefer HealablePage.getBy*(), which delegates to Playwright.
 */
export function buildRoleSelector(
  role: string,
  options?: { name?: string | RegExp; exact?: boolean }
): string {
  return describeRole(role as Parameters<Page['getByRole']>[0], options).key;
}

export function buildTextSelector(text: string | RegExp, options?: { exact?: boolean }): string {
  return describeText(text, options).key;
}

export function buildLabelSelector(label: string | RegExp): string {
  return describeLabel(label).key;
}

export function buildPlaceholderSelector(placeholder: string | RegExp): string {
  return describePlaceholder(placeholder).key;
}
