import { Redirect } from 'expo-router';

/** Legacy `/radar-help` (old links, bookmarks): the radar group of the help page. */
export default function RadarHelpRedirect() {
  return <Redirect href="/help?section=map" />;
}
