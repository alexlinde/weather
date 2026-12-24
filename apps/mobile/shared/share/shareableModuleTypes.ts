import type { ReactNode } from 'react';

import type { CaptionWhen } from './shareCaption.utils';

export interface ShareableModuleProps {
  /** Module name: spoken by the button and used for the file name. */
  title: string;
  /** Location shown in the caption. */
  place: string;
  /** The location's UTC offset in minutes; null = the device's zone. */
  offsetMin: number | null;
  /** The instant the module shows (an observation); default: when it is shared. */
  when?: CaptionWhen;
  /**
   * The module fills its parent (the radar screen). It then places its own `ShareNotice`.
   */
  fill?: boolean;
  children: ReactNode;
  testID?: string;
}
