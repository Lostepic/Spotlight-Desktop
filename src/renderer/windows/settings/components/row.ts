import { inject, type InjectionKey } from "vue";

/** Ids of the enclosing SettingRow's title and description, so its control is labelled without repeating text. */
export type RowContext = { labelId: string; descriptionId: string | undefined };
export const ROW_KEY: InjectionKey<RowContext> = Symbol("setting-row");

export function useRow(): RowContext | undefined {
  return inject(ROW_KEY, undefined);
}
