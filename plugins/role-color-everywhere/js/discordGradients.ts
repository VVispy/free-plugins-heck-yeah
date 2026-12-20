import { getModules } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { instead } from '@valenced/patcher'
import { getSetting } from './shared'

type Check = (...args: unknown[]) => unknown

interface EnhancedRoleColorsModule {
	/** useHasEnhancedRoleColors, a hook */
	default: Check
	getHasEnhancedRoleColors: Check
	useHasEnhancedRoleColorsForRole: Check
	getHasEnhancedRoleColorsForRole: Check
}

const Checks = [
	'default',
	'getHasEnhancedRoleColors',
	'useHasEnhancedRoleColorsForRole',
	'getHasEnhancedRoleColorsForRole',
] as const

/**
 * Turns off the gradients Discord draws itself, such as on names in the member list, while gradients are off.
 * These are Discord's checks for whether a guild has enhanced role colors.
 */
export function patchDiscordGradients(reportError: (e: unknown) => void) {
	const unpatches: (() => unknown)[] = []

	const unsubscribe = getModules(
		withProps<EnhancedRoleColorsModule>(
			'getHasEnhancedRoleColors',
			'getHasEnhancedRoleColorsForRole',
		),
		module => {
			if (Checks.some(key => typeof module?.[key] !== 'function')) {
				reportError(
					"Discord's gradient role colors have changed: they show even with gradients off.",
				)
				return
			}
			for (const key of Checks) {
				unpatches.push(
					instead(module, key, function (args, original) {
						// Two of these are hooks, so the original always runs to keep React's hook order.
						const result = Reflect.apply(original, this, args)
						return getSetting('gradients') ? result : false
					}),
				)
			}
		},
		{ max: 1 },
	)

	return () => {
		unsubscribe()
		for (const unpatch of unpatches) unpatch()
	}
}
