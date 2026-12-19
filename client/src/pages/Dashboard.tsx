import { Link } from 'react-router-dom';
import { useApp } from '../store';
import {
  ErrorBox,
  Loading,
  PageHeader,
  Panel,
  StatCard,
  Badge,
  Progress,
  DataTable,
  Column,
  AttentionList,
  formatPeriod,
} from '../components';
import { fmtDateTime, fmtKzt, fmtKg, fmtNum, fmtPct, periodLabel } from '../format';

export default function Dashboard() {
  const { state, period, dataVersion, period: p } = useApp();
  const { data, loading, error } = useFetch2('/api/dashboard?period=' + encodeURIComponent(p), [p, dataVersion]);

  const periodOptions = (state?.periods || []).map((x: any) => ({
    value: x.period,
    label: periodLabel(x.period) + (x.total ? ' · ' + fmtKzt(x.total) : ' · нет данных'),
  }));

  ...
}
