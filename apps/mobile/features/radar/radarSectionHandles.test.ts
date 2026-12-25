import { beforeEach, describe, expect, it } from '@jest/globals';

import { RadarCamera } from './RadarCamera';
import { useRadarSectionStore } from './radarSection.store';
import { defaultLine, lineMiddle, MAX_SECTION_KM, sectionLengthKm } from './radarSection.utils';
import { createSectionHandles } from './radarSectionHandles';

const CENTER = { lng: -120, lat: 39 };
const store = useRadarSectionStore;

function setup() {
  const cam = new RadarCamera();
  cam.setViewport(400, 800, 1);
  cam.jumpTo({ center: CENTER, zoom: 7, pitch: 0, bearing: 0 });
  store.getState().open(defaultLine(CENTER, 7, 400)); // ends at x 80 and 320, y 400
  const handles = createSectionHandles({
    project: (lng, lat) => cam.project(lng, lat),
    unproject: (x, y) => cam.unproject(x, y),
  });
  return { cam, handles };
}

describe('slice handles', () => {
  beforeEach(() => store.getState().close());

  it('takes the end under the finger and leaves the other one', () => {
    const { cam, handles } = setup();
    const { b } = store.getState().line!;
    expect(handles.grab(90, 405)).toBe(true); // 10 px off the handle: no jump
    handles.drag(110, 305);
    const { line, dragging } = store.getState();
    const a = cam.project(line!.a.lng, line!.a.lat)!;
    expect(a.x).toBeCloseTo(100, 3);
    expect(a.y).toBeCloseTo(300, 3);
    expect(line!.b).toEqual(b);
    expect(dragging).toBe(true);
    handles.drop();
    expect(store.getState().dragging).toBe(false);
  });

  it('moves the whole line by its middle', () => {
    const { cam, handles } = setup();
    expect(handles.grab(200, 400)).toBe(true);
    handles.drag(230, 300);
    const m = lineMiddle(store.getState().line!);
    const p = cam.project(m.lng, m.lat)!;
    expect(p.x).toBeCloseTo(230, 3);
    expect(p.y).toBeCloseTo(300, 3);
  });

  it('leaves the rest of the map to the camera', () => {
    const { handles } = setup();
    expect(handles.grab(140, 400)).toBe(false); // on the line, between handles
    store.getState().close();
    expect(handles.grab(80, 400)).toBe(false);
    handles.drag(0, 0);
    expect(store.getState().line).toBeNull();
  });

  it('never makes a line too long or collapses it', () => {
    const { handles } = setup();
    handles.grab(80, 400);
    handles.drag(0, 0);
    expect(sectionLengthKm(store.getState().line!)).toBeLessThanOrEqual(MAX_SECTION_KM);
    const before = store.getState().line;
    handles.drag(320, 400); // onto B
    expect(store.getState().line).toBe(before);
  });

  it('forgets the point being read when the line moves', () => {
    const { handles } = setup();
    store.getState().setProbe({ t: 0.5, heightM: 3000 });
    handles.grab(200, 400);
    handles.drag(210, 400);
    expect(store.getState().probe).toBeNull();
  });
});
