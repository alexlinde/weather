import type { ReactNode } from 'react';
import { UpdateRequiredScreen } from './UpdateRequiredScreen';
import { useUpdateRequired } from './useUpdateRequired';

/** Replaces the app with the "Update required" screen when this build is older than the backend's minimum. */
export function UpdateGate({ children }: { children: ReactNode }) {
  const required = useUpdateRequired();
  return required ? <UpdateRequiredScreen /> : <>{children}</>;
}
