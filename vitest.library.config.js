// SPDX-License-Identifier: AGPL-3.0-or-later
// `npm run test:library`, apart from `npm test`: it downloads files.
import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: { environment: 'jsdom', include: ['tests/library/check.js'] },
})
