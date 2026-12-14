import type { AlertButton } from 'react-native';
import { describe, it, expect, jest } from '@jest/globals';
import { promptRename, type PromptFn } from './renamePrompt';

function setup(renameResult: boolean) {
  const prompt = jest.fn<PromptFn>();
  const rename = jest.fn<(name: string) => boolean>().mockReturnValue(renameResult);
  promptRename('Brooklyn', rename, prompt);
  const [title, , buttons, type, defaultValue] = prompt.mock.calls[0];
  const list = buttons as AlertButton[];
  const save = list.find((b) => b.text === 'Save');
  return { prompt, rename, title, list, type, defaultValue, save };
}

describe('promptRename', () => {
  it('opens a plain-text prompt prefilled with the current name', () => {
    const { prompt, title, list, type, defaultValue } = setup(true);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(title).toBe('Rename location');
    expect(type).toBe('plain-text');
    expect(defaultValue).toBe('Brooklyn');
    expect(list.map((b) => b.text)).toEqual(['Cancel', 'Save']);
    expect(list[0].style).toBe('cancel');
  });

  it('Save renames with the typed text', () => {
    const { save, rename } = setup(true);
    save?.onPress?.('BK' as never);
    expect(rename).toHaveBeenCalledWith('BK');
  });

  it('a rejected (empty) name is ignored: no re-prompt', () => {
    const { save, rename, prompt } = setup(false);
    save?.onPress?.('  ' as never);
    expect(rename).toHaveBeenCalledWith('  ');
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('Cancel does not rename', () => {
    const { list, rename } = setup(true);
    list[0].onPress?.();
    expect(rename).not.toHaveBeenCalled();
  });
});
