import type { useRouter } from 'expo-router';

/** Leave a modal sheet; opened by deep link (no history) it goes to the dashboard. */
export function closeModal(router: ReturnType<typeof useRouter>) {
  if (router.canGoBack?.() === false) router.replace('/');
  else router.back();
}

/** Text-button hit area: >= 44 pt tall. */
export const SHEET_ACTION = 'min-h-[44px] justify-center px-2';
