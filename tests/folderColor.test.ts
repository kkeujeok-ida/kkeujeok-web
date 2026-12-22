// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { localFolderColors } from '../src/library/folderColor'

test('colors an older version kept on this browser map to the palette by position', () => {
  localStorage.setItem('kkeujeok.folderColors', '{"a":"#FFD54F","b":"#A1887F","c":"red"}')
  expect(localFolderColors.read()).toEqual({ a: 2, b: 7 })
  localFolderColors.drop(['a'])
  expect(localFolderColors.read()).toEqual({ b: 7 })
  localStorage.setItem('kkeujeok.folderColors', 'broken')
  expect(localFolderColors.read()).toEqual({})
})
