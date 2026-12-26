import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { useSchemeStore } from '../../../shared/theme/scheme.store';
import { useRadarProductStore } from '../../radar/radarProduct.store';
import fixture from '../../radar/radarProducts.fixture.json';
import type { RadarProductsResponse } from '../../radar/radarProducts.utils';
import { RadarButtonColumn } from '../../radar/components/RadarButtonColumn';
import RadarHelpRedirect from '../../../app/radar-help';
import { HelpScreen } from './HelpScreen';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockBack = jest.fn();
let mockParams: { section?: string } = {};
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, canGoBack: () => mockCanGoBack, replace: mockReplace, push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  // The native header's slots render inline so Done can be pressed.
  Stack: {
    Screen: (p: object) => require('../../../shared/test/mockStackScreen').HeaderRightItems(p),
  },
  Redirect: ({ href }: { href: string }) => {
    const { Text } = require('react-native');
    return <Text testID="redirect">{href}</Text>;
  },
}));

const layout = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 300, height: 100 } } });
const ids = ['map', 'basics', 'reflectivity', 'products', 'warnings', 'locations', 'pin', '3d', 'slice', 'timeline', 'gestures', 'home', 'station', 'humidity', 'pressure', 'sunmoon', 'safety'];
const testIdFor = (id: string) => (['map', 'home'].includes(id) ? `help-group-${id}` : id === 'safety' ? 'help-group-safety' : `radar-help-section-${id}`);
/** Lay out every group/section at y = 100 * index. */
const layoutAll = async () => {
  for (const [i, id] of ids.entries()) await fireEvent(screen.getByTestId(testIdFor(id)), 'layout', layout(100 * i));
};
const scrolled: unknown[] = [];
// The jest ScrollView mock has no scrollTo; give it one that records its argument.
(require('react-native').ScrollView.prototype as { scrollTo: (a: unknown) => void }).scrollTo = (a) => void scrolled.push(a);

const products = (fixture as RadarProductsResponse).products;

describe('HelpScreen', () => {
  beforeEach(() => {
    scrolled.length = 0;
  });

  it('explains the pressure trend arrow with its steady threshold', async () => {
    await render(<HelpScreen />);
    expect(screen.getByTestId('radar-help-section-pressure')).toHaveTextContent(/weight of the air.*0\.5 hPa.*0\.015\s+inHg/);
    expect(screen.getByTestId('radar-help-section-humidity')).toHaveTextContent(/Dew point.*Relative humidity/);
  });

  it.each(['light', 'dark'] as const)('renders sections and legends in %s', async (scheme) => {
    useSchemeStore.setState({ scheme });
    useRadarProductStore.setState({ registry: products });
    await render(<HelpScreen />);
    for (const id of ['basics', 'reflectivity', 'products', 'warnings', 'locations', 'pin', '3d', 'slice', 'timeline', 'gestures', 'humidity', 'pressure', 'sunmoon', 'share', 'safety']) {
      expect(screen.getByTestId(`radar-help-section-${id}`)).toBeTruthy();
    }
    for (const id of ['mesh', 'vil', 'echotop18', 'rotation60', 'qpe1h', 'preciptype']) {
      expect(screen.getByTestId(`radar-help-product-${id}`)).toBeTruthy();
      expect(screen.getByTestId(`radar-help-legend-${id}`)).toBeTruthy();
    }
    expect(screen.getByTestId('radar-help-dbz-purple')).toBeTruthy();
    expect(screen.getByTestId('radar-help-warning-table')).toBeTruthy();
  });

  it('says where the precipitation type comes from and what it leaves out', async () => {
    useRadarProductStore.setState({ registry: products });
    await render(<HelpScreen />);
    const card = screen.getByTestId('radar-help-product-preciptype');
    expect(card).toHaveTextContent(/NOAA.*radar.*temperatures from a weather model/);
    expect(card).toHaveTextContent(/Sleet and freezing rain are not shown separately/);
    expect(screen.getByTestId('radar-help-legend-preciptype')).toHaveTextContent(/Rain.*Convective rain.*Snow.*Rain and hail/);
  });

  it('explains the vertical slice after 3D, with the terrain credit', async () => {
    await render(<HelpScreen />);
    expect(screen.getByTestId('radar-help-section-slice')).toHaveTextContent(/ends A and B.*Hatched.*not the same as dry/);
    expect(screen.getByTestId('radar-help-section-slice')).toHaveTextContent(/Terrain: 3DEP.*U\.S\. Geological Survey.*INEGI/);
    const order = screen.getAllByTestId(/^(radar-help-section|help-toc)-(3d|slice|timeline)$/).map((n) => n.props.testID);
    expect(order).toEqual([
      'help-toc-3d', 'help-toc-slice', 'help-toc-timeline',
      'radar-help-section-3d', 'radar-help-section-slice', 'radar-help-section-timeline',
    ]);
  });

  it('the section param scrolls to the slice section', async () => {
    mockParams = { section: 'slice' };
    try {
      await render(<HelpScreen />);
      await fireEvent(screen.getByTestId('radar-help-section-slice'), 'layout', layout(500));
      expect(scrolled).toEqual([{ y: 492, animated: true }]);
    } finally {
      mockParams = {};
    }
  });

  it('has a contents block with a chip per group and subsection', async () => {
    await render(<HelpScreen />);
    for (const id of ['map', 'home', 'safety', 'reflectivity', 'pressure']) expect(screen.getByTestId(`help-toc-${id}`)).toBeTruthy();
    expect(screen.getByTestId('radar-help-section-humidity')).toBeTruthy();
    expect(screen.getByText('How to read the radar map and the readings on the home screen.')).toBeTruthy();
  });

  it('a contents chip scrolls to the measured offset (minus a margin)', async () => {
    await render(<HelpScreen />);
    await layoutAll();
    await fireEvent.press(screen.getByTestId('help-toc-pressure'));
    expect(scrolled).toEqual([{ y: 100 * ids.indexOf('pressure') - 8, animated: true }]);
  });

  it('the section param scrolls to that group once laid out', async () => {
    mockParams = { section: 'map' };
    try {
      await render(<HelpScreen />);
      expect(scrolled).toEqual([]);
      await fireEvent(screen.getByTestId('help-group-map'), 'layout', layout(240));
      expect(scrolled).toEqual([{ y: 232, animated: true }]);
    } finally {
      mockParams = {};
    }
  });

  it('Back to top is offered at the end of each group', async () => {
    await render(<HelpScreen />);
    expect(screen.getAllByTestId('help-back-to-top')).toHaveLength(3);
  });

  it('Done goes home when there is no history', async () => {
    mockCanGoBack = false;
    await render(<HelpScreen />);
    await fireEvent.press(screen.getByTestId('radar-help-done'));
    expect(mockReplace).toHaveBeenCalledWith('/');
    mockCanGoBack = true;
  });

  it('Done closes', async () => {
    await render(<HelpScreen />);
    await fireEvent.press(screen.getByTestId('radar-help-done'));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe('/radar-help', () => {
  it('redirects to the map group of /help', async () => {
    await render(<RadarHelpRedirect />);
    expect(screen.getByTestId('redirect')).toHaveTextContent('/help?section=map');
  });
});

describe('RadarButtonColumn help button', () => {
  const base = {
    viewMode: 'composite' as const,
    layersOpen: false,
    onToggleLayers: jest.fn(),
    onToggle3d: jest.fn(), sectionOpen: false, onToggleSection: jest.fn(),
    bearing: 0,
    showReset: false,
    onResetOrientation: jest.fn(),
  };
  it('opens help, 44 pt, after the Slice button', async () => {
    const onHelp = jest.fn();
    await render(<RadarButtonColumn {...base} onHelp={onHelp} />);
    const b = screen.getByTestId('radar-help-button');
    expect(b.props.accessibilityLabel).toBe('Radar help');
    await fireEvent.press(b);
    expect(onHelp).toHaveBeenCalled();
    const ids = screen.getByTestId('radar-button-column').props.children.flat().filter(Boolean).map((c: { key: string }) => c.key);
    expect(ids.indexOf('radar-help-button')).toBe(ids.indexOf('radar-section-button') + 1);
  });
  it('is absent without onHelp', async () => {
    await render(<RadarButtonColumn {...base} />);
    expect(screen.queryByTestId('radar-help-button')).toBeNull();
  });
});
