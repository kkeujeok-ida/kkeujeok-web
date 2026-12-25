// Tests that fake a layout would open the first-use tutorial over the screen; only tutorial.test.ts runs the real one.
import { vi } from 'vitest'

vi.mock('../src/ui/Tutorial', () => ({ Tutorial: () => null }))
