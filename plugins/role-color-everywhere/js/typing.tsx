import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getModules } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { after, HookPriority, instead } from '@valenced/patcher'
import { cloneElement, isValidElement } from 'react'
import { paintInlineName } from './gradient'
import { replaceElement, wrapComponent } from './react'
import { getMemberColors, getSetting } from './shared'
import type { ReactElement, ReactNode } from 'react'

interface TypingProps {
	channel?: { guild_id?: string | null } | null
	typingUserIds?: string[]
}

type RenderItem = (...args: unknown[]) => ReactNode

interface TypingIndicatorModule {
	default: { type: (...args: unknown[]) => ReactNode }
	useTypingUserIdsForDisplay: unknown
}

interface CustomTypingIndicatorModule {
	getViewableCustomTypingIndicatorConfig(...args: unknown[]): unknown
	useCurrentCustomTypingIndicatorConfig: unknown
}

interface TypingTextProps {
	variant?: unknown
	children?: ReactNode
}

/**
 * <TypingIndicator channel={...}>
 *   <TransitionItem renderItem={...}>
 *     <TypingIndicatorInner channel={...} typingUserIds={[A, B]}>
 *       ...
 *         <Text variant="text-xs/medium">
 *           <Text>A</Text>, " and ", <Text>B</Text>, " are typing..."
 */
export function patchTypingIndicator(reportError: (e: unknown) => void) {
	const unpatches: (() => unknown)[] = []
	const patchedRenderItems = new WeakMap<RenderItem, RenderItem>()

	const transform = (tree: ReactNode, props: TypingProps) => {
		if (!getSetting('typingIndicator')) return tree

		try {
			return colorNames(tree, props, transform)
		} catch (e) {
			reportError(e)
			return tree
		}
	}

	const unsubscribe = getModuleWithImportedPath<TypingIndicatorModule>(
		'modules/chat/native/TypingIndicator.tsx',
		module => {
			const TypingIndicator = module?.default
			if (typeof TypingIndicator?.type !== 'function') {
				reportError(
					'The typing indicator has changed: its names are not colored.',
				)
				return
			}
			unpatches.push(
				after(
					TypingIndicator,
					'type',
					tree => {
						const item = tree as ReactElement<{ renderItem?: RenderItem }>
						const renderItem = item?.props?.renderItem
						if (typeof renderItem !== 'function') return tree

						let patched = patchedRenderItems.get(renderItem)
						if (!patched) {
							patched = (...args) => {
								const element = renderItem(...args)
								if (!isValidElement<TypingProps>(element)) return element

								const Inner = wrapComponent<TypingProps>(
									element.type,
									transform,
								)
								return Inner ? (
									<Inner key={element.key} {...element.props} />
								) : (
									element
								)
							}
							patchedRenderItems.set(renderItem, patched)
						}

						// The element may be cached, so it's never mutated
						return cloneElement(item, { renderItem: patched })
					},
					{ priority: HookPriority.HIGH },
				),
			)
		},
	)

	// Shows custom typing messages (Nitro) as regular ones
	const unsubscribeCustom = getModules(
		withProps<CustomTypingIndicatorModule>(
			'getViewableCustomTypingIndicatorConfig',
			'useCurrentCustomTypingIndicatorConfig',
		),
		module => {
			if (
				typeof module?.getViewableCustomTypingIndicatorConfig !== 'function'
			) {
				reportError(
					'Custom typing messages have changed: they are shown as Discord shows them.',
				)
				return
			}
			unpatches.push(
				instead(
					module,
					'getViewableCustomTypingIndicatorConfig',
					function (args, original) {
						return getSetting('typingIndicator') &&
							getSetting('regularTypingMessages')
							? null
							: Reflect.apply(original, this, args)
					},
				),
			)
		},
		{ max: 1 },
	)

	return () => {
		unsubscribe()
		unsubscribeCustom()
		for (const unpatch of unpatches) unpatch()
	}
}

/**
 * Users with a custom typing message get the text rendered inside this instead.
 *
 * <CustomTypingIndicatorDisplay config={...} username="A" onPress={...}>
 *   <PressableOpacity>
 *     <Stack>
 *       <CustomTypingIndicatorGlyph config={...} />
 *       <Text variant="text-xs/medium"><Text>A</Text>, " is vibing..."</Text>
 */
const isCustomTypingIndicator = (element: ReactElement<object>) =>
	typeof element.type === 'function' &&
	'config' in element.props &&
	'username' in element.props

function colorNames(
	tree: ReactNode,
	props: TypingProps,
	transform: (tree: ReactNode, props: TypingProps) => ReactNode,
): ReactNode {
	const { channel, typingUserIds } = props
	const guildId = channel?.guild_id
	if (!guildId || !typingUserIds?.length) return tree

	// "Several people are typing..." has no names to color
	const isTypingText = (
		element: unknown,
	): element is ReactElement<TypingTextProps> =>
		isValidElement<TypingTextProps>(element) &&
		element.type === Design.Text &&
		Array.isArray(element.props.children) &&
		element.props.children.filter(child => isValidElement(child)).length ===
			typingUserIds.length

	const paintNames = (text: ReactElement<TypingTextProps>) => {
		const { children, variant } = text.props
		let index = 0

		const parts = (children as ReactNode[]).map(child => {
			if (!isValidElement<{ style?: unknown }>(child)) return child

			const colors = getMemberColors(guildId, typingUserIds[index++])
			return colors ? paintInlineName(child, colors, variant) : child
		})

		return cloneElement(text, undefined, ...parts)
	}

	return replaceElement(
		tree,
		element =>
			isTypingText(element) ||
			isTypingText(element.props.text) ||
			isCustomTypingIndicator(element),
		element => {
			if (isCustomTypingIndicator(element)) {
				const Custom = wrapComponent<TypingProps>(element.type, transform)
				if (!Custom) return element

				// The extra props are only read by the wrapper
				return (
					<Custom
						key={element.key}
						{...element.props}
						channel={channel}
						typingUserIds={typingUserIds}
					/>
				)
			}

			return isTypingText(element)
				? paintNames(element)
				: cloneElement(element, { text: paintNames(element.props.text) })
		},
	)
}
