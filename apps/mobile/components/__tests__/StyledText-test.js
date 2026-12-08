import * as React from 'react';
import { render } from '@testing-library/react-native';

import { MonoText } from '../StyledText';

it(`renders correctly`, () => {
  // Render inside act() (via Testing Library) so the commit finishes before the
  // test ends; a bare react-test-renderer create() rendered after teardown and
  // made jest 30 exit non-zero.
  const tree = render(<MonoText>Snapshot test!</MonoText>).toJSON();

  expect(tree).toMatchSnapshot();
});
