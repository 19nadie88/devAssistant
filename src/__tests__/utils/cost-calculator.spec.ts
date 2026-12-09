import { expect, test } from 'vitest'
import { calculateCost } from '../../utils/cost-calculator.js'
import type { TokenUsage } from '../../utils/cost-calculator.js'

test('cost-calculator returns cost usage', () => {
    const tokenUsage: TokenUsage = {
        inputTokens: 300,
        outputTokens: 300,
        model: 'claude-sonnet-4-6'
    }

    const result = calculateCost(tokenUsage);
    expect(result).toEqual({
        inputCost: 0.0009,
        outputCost: 0.0045,
        totalCost: 0.005399999999999999,
        model: 'claude-sonnet-4-6',
        formatted: '$0.0054'
    })
})