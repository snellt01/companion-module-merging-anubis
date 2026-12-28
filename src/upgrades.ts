import type {
	CompanionMigrationAction,
	CompanionStaticUpgradeScript,
	ExpressionOrValue,
	JsonValue,
} from '@companion-module/base'
import type { ModuleConfig } from './config.js'

const plain = <T extends JsonValue>(value: T): ExpressionOrValue<T> => ({ value, isExpression: false })

/** A fixed (non-expression) option's value, or undefined */
function fixed(action: CompanionMigrationAction, key: string): JsonValue | undefined {
	const o = action.options[key]
	return o && !o.isExpression ? o.value : undefined
}

/**
 * 0.4.0: the channel processing actions of 0.3.0 become the categorised
 * ones ("EQ: …", "Dynamics (Compressor): …"). An action whose section or
 * band is an expression is left as it was (and then shows as unknown).
 */
const v040ProcessingActions: CompanionStaticUpgradeScript<ModuleConfig> = (_context, props) => {
	const updatedActions: CompanionMigrationAction[] = []
	for (const action of props.actions) {
		const { strip, set } = action.options
		switch (action.actionId) {
			case 'channel_section': {
				const section = fixed(action, 'section')
				if (section !== 'eq' && section !== 'dynamics') continue
				action.actionId = section === 'eq' ? 'eq_on' : 'dyn_on'
				action.options = { strip, set }
				break
			}
			case 'channel_dyn_band': {
				const band = fixed(action, 'band')
				if (band !== 'comp' && band !== 'lim') continue
				action.actionId = `dyn_${band}_in`
				action.options = { strip, set }
				break
			}
			case 'channel_dyn_threshold':
			case 'channel_dyn_threshold_step': {
				const band = fixed(action, 'band')
				if (band !== 'comp' && band !== 'lim') continue
				const step = action.actionId === 'channel_dyn_threshold_step'
				action.actionId = step ? `dyn_${band}_step` : `dyn_${band}`
				// Companion checks every option, hidden ones too: give the others their defaults
				action.options = {
					strip,
					param: plain('threshold'),
					threshold: action.options.db,
					...(band === 'comp' ? { ratio: plain(step ? 1 : 4) } : {}),
					attack: plain(step ? 1 : 10),
					release: plain(step ? 1 : 200),
				}
				break
			}
			default:
				continue
		}
		updatedActions.push(action)
	}
	return { updatedConfig: null, updatedActions, updatedFeedbacks: [] }
}

export const UpgradeScripts: CompanionStaticUpgradeScript<ModuleConfig>[] = [
	/*
	 * Once added, a script can't be removed or reordered: Companion runs the
	 * ones a saved configuration hasn't had yet, in order.
	 */
	v040ProcessingActions,
]
