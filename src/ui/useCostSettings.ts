import { DEFAULT_COST, type CostSettings } from '@findingtrail/domain';
import { useDataSource } from '../data/DataProvider';
import { useAsync } from './useAsync';

/** Cost assumptions set in Admin; the defaults while they load or when they cannot be read. */
export function useCostSettings(): CostSettings {
  const source = useDataSource();
  const { state } = useAsync(() => source.getAppConfig(), 'app-config-cost');
  return state.status === 'ready' && state.data.cost ? state.data.cost : DEFAULT_COST;
}
