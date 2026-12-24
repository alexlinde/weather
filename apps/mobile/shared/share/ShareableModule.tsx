import type { ShareableModuleProps } from './shareableModuleTypes';

/** Web: sharing is an app feature, so the module is left as it is (no context, hence no button). */
export function ShareableModule({ children }: ShareableModuleProps) {
  return <>{children}</>;
}
