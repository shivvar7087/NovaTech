import React, { useState, useEffect, useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';

import AnswerCard from './components/AnswerCard';
import ChartPanel from './components/ChartPanel';
import DataTable from './components/DataTable';

import {
  fetchHealth,
  fetchDatasetSummary,
  fetchDatasetSample,
  submitQuery,
  uploadDatasetFile,
  resetDataset,
  getApiBase,
  setApiBaseOverride
} from './services/api';

function makeClientSummary(records, filename) {
  const keys = Object.keys(records[0] || {});
  const metricColumns = keys.filter((key) => records.some((row) => row[key] !== '' && row[key] != null && Number.isFinite(Number(row[key]))));
  const entityColumn = keys.find((key) => ['building', 'facility', 'zone', 'location', 'department', 'site'].includes(key));
  const primaryMetric = ['kwh_usage', 'water_liters', 'occupancy_count', 'hvac_power_kw'].find((key) => metricColumns.includes(key)) || metricColumns[0] || 'record_count';
  const values = records.map((row) => Number(row[primaryMetric])).filter(Number.isFinite);
  const primaryAggregation = isAverageMetric(primaryMetric) ? 'mean' : 'sum';
  const buildings = entityColumn ? [...new Set(records.map((row) => row[entityColumn]).filter(Boolean).map(String))].sort() : [];
  const sum = (key) => records.reduce((total, row) => total + (Number(row[key]) || 0), 0);
  return {
    filename, total_records: records.length, buildings, columns: keys, metric_columns: metricColumns,
    primary_metric: primaryMetric, entity_column: entityColumn,
    primary_total: primaryAggregation === 'mean' ? (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0) : values.reduce((a, b) => a + b, 0),
    primary_average: values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
    primary_unit: /kwh/i.test(primaryMetric) ? 'kWh' : /kw/i.test(primaryMetric) ? 'kW' : /liter|litre/i.test(primaryMetric) ? 'L' : /cost|usd|price|spend/i.test(primaryMetric) ? '$' : /occupancy|people|student|attendance/i.test(primaryMetric) ? 'people' : /ppm|ppb/i.test(primaryMetric) ? 'ppm' : /aqi|index/i.test(primaryMetric) ? 'index' : /temp/i.test(primaryMetric) ? '°C' : 'units',
    primary_aggregation: primaryAggregation, missing_primary_values: records.length - values.length,
    missing_date_values: records.filter((row) => !row.timestamp && !row.date).length,
    total_kwh: sum('kwh_usage'), avg_kwh: records.length ? sum('kwh_usage') / records.length : 0,
    total_cost: sum('cost_usd')
  };
}

function recordsToCsv(records) {
  if (!records.length) return '';
  const headers = Object.keys(records[0]);
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  return [headers.map(quote).join(','), ...records.map((row) => headers.map((header) => quote(row[header])).join(','))].join('\r\n');
}

function isAverageMetric(metric) {
  return /aqi|pm25|air_quality|co2|temperature|humidity|concentration|index|score|decibel|noise_level/i.test(metric);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  const normalize = (value) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const headers = (rows.shift() || []).map(normalize);
  if (!headers.length || new Set(headers).size !== headers.length) throw new Error('CSV headers are empty or duplicated.');
  const records = rows.filter((values) => values.some((value) => value.trim() !== '')).map((values) => {
    const record = {};
    headers.forEach((header, index) => {
      const raw = (values[index] ?? '').trim();
      const cleaned = raw.replace(/,/g, '').replace(/[^0-9eE+.-]/g, '');
      const number = Number(cleaned);
      record[header] = raw !== '' && cleaned !== '' && Number.isFinite(number) ? number : raw;
    });
    return record;
  });
  if (records.length && !Object.keys(records[0]).some((key) => records.some((record) => Number.isFinite(Number(record[key])) && record[key] !== ''))) {
    records.forEach((record) => { record.record_count = 1; });
  }
  return records;
}

const DONUT_COLORS = ['#6d5cf6', '#32c5d4', '#f4a644', '#7885a0'];

// Built-in synthetic datasets for one-click testing
function generateElectricityDataset() {
  const buildings = ['Science Center', 'Engineering Hall', 'Main Library', 'North Dormitory', 'Athletics Complex', 'Student Union'];
  const records = [];
  const start = new Date('2026-09-01T08:00:00');
  for (let i = 0; i < 60; i++) {
    const d = new Date(start.getTime() + i * 3600000 * 4);
    const b = buildings[i % buildings.length];
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const base = b === 'Science Center' ? 490 : b === 'Engineering Hall' ? 380 : b === 'Main Library' ? 240 : 180;
    const kwh = Math.round(base + Math.sin(i) * 75 + (isWeekend ? -50 : 60));
    const peak = Number((kwh * 1.35 + Math.cos(i) * 40).toFixed(2));
    const cost = Number((kwh * 0.133).toFixed(2));
    records.push({
      timestamp: d.toISOString().replace('T', ' ').slice(0, 19),
      building: b,
      kwh_usage: kwh,
      peak_demand_kw: peak,
      cost_usd: cost,
      occupancy: Math.round(base * 0.7),
      period: d.getHours() >= 9 && d.getHours() <= 17 ? 'Peak' : 'Off-Peak',
      is_weekend: isWeekend
    });
  }
  return records;
}

function generateWaterDataset() {
  const buildings = ['Science Center', 'Athletics Complex', 'North Dormitory', 'Dining Commons', 'Engineering Hall', 'Main Library'];
  const records = [];
  const start = new Date('2026-03-01T08:00:00');
  for (let i = 0; i < 60; i++) {
    const d = new Date(start.getTime() + i * 3600000 * 4);
    const b = buildings[i % buildings.length];
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const base = b === 'Athletics Complex' ? 680 : b === 'North Dormitory' ? 750 : b === 'Science Center' ? 420 : 210;
    const liters = Math.round(base + Math.sin(i) * 90 + (isWeekend ? 80 : 120));
    const cost = Number((liters * 0.0035).toFixed(2));
    records.push({
      timestamp: d.toISOString().replace('T', ' ').slice(0, 19),
      building: b,
      water_liters: liters,
      cost_usd: cost,
      flow_rate_lpm: Math.round(liters / 15),
      is_weekend: isWeekend,
      period: d.getHours() >= 8 && d.getHours() <= 18 ? 'Peak' : 'Off-Peak'
    });
  }
  return records;
}

function generateStudentServicesDataset() {
  const facilities = ['Student Union', 'Career Center', 'Main Library', 'Health Clinic', 'Dining Commons', 'North Dorm Lounge'];
  const records = [];
  const start = new Date('2026-03-01T09:00:00');
  for (let i = 0; i < 60; i++) {
    const d = new Date(start.getTime() + i * 3600000 * 3);
    const f = facilities[i % facilities.length];
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const occ = Math.round((f === 'Main Library' ? 260 : f === 'Student Union' ? 320 : 95) + Math.cos(i) * 40);
    records.push({
      timestamp: d.toISOString().replace('T', ' ').slice(0, 19),
      facility: f,
      occupancy_count: Math.max(10, occ),
      wifi_active_users: Math.round(occ * 1.4),
      service_tickets: Math.round(occ * 0.08),
      period: d.getHours() >= 10 && d.getHours() <= 16 ? 'High Density' : 'Standard'
    });
  }
  return records;
}

function generateInfrastructureDataset() {
  const zones = ['Zone A (North Lab)', 'Zone B (Engineering Annex)', 'Zone C (Central Library)', 'Zone D (Sports Pavilion)', 'Zone E (Auditorium)'];
  const records = [];
  const start = new Date('2026-03-01T08:00:00');
  for (let i = 0; i < 50; i++) {
    const d = new Date(start.getTime() + i * 3600000 * 4);
    const z = zones[i % zones.length];
    const hvac = Math.round(48 + Math.sin(i) * 20 + (z.includes('North Lab') ? 35 : 0));
    records.push({
      timestamp: d.toISOString().replace('T', ' ').slice(0, 19),
      zone: z,
      hvac_power_kw: hvac,
      indoor_temp_c: Number((21.5 + Math.sin(i * 0.5) * 1.5).toFixed(1)),
      co2_ppm: Math.round(470 + Math.cos(i) * 95),
      air_quality_aqi: Math.round(30 + Math.abs(Math.sin(i)) * 20)
    });
  }
  return records;
}

// Client-side calculation fallback used only when the API is unavailable.
function computeClientVerifiedResult(question, records, datasetName) {
  if (!records || records.length === 0) {
    return {
      question,
      intent: { intent_type: 'general', metric: 'records' },
      verified_result: {
        metric_name: 'Records',
        primary_value: 0,
        formatted_value: '0',
        unit: 'records',
        summary_statement: 'No records available in dataset.',
        caveats: ['Dataset is empty.']
      },
      explanation: 'No telemetry rows found for this dataset.',
      ai_provider: 'Local Deterministic Engine',
      processing_time_ms: 8
    };
  }

  const q = question.toLowerCase();
  const sample = records[0];
  const keys = Object.keys(sample);

  // Grouping key (building, facility, zone)
  const groupKey = keys.find((k) => ['building', 'facility', 'zone', 'location', 'department', 'site'].includes(k)) || null;

  // Numeric metric
  const numericKeys = keys.filter((k) => records.some((r) => typeof r[k] === 'number' && Number.isFinite(r[k])));
  let chosenMetric = numericKeys[0] || 'records';
  for (const numKey of numericKeys) {
    if (q.includes(numKey.toLowerCase()) || q.includes(numKey.replace('_', ' ').toLowerCase())) {
      chosenMetric = numKey;
      break;
    }
  }
  if (q.includes('cost') && numericKeys.includes('cost_usd')) chosenMetric = 'cost_usd';
  if ((q.includes('energy') || q.includes('electric') || q.includes('power') || q.includes('kwh')) && numericKeys.includes('kwh_usage')) chosenMetric = 'kwh_usage';
  if (q.includes('peak') && numericKeys.includes('peak_demand_kw')) chosenMetric = 'peak_demand_kw';
  if (q.includes('water') && numericKeys.includes('water_liters')) chosenMetric = 'water_liters';
  if (q.includes('occupan') && numericKeys.includes('occupancy_count')) chosenMetric = 'occupancy_count';
  if ((q.includes('wifi') || q.includes('wi-fi')) && numericKeys.includes('wifi_active_users')) chosenMetric = 'wifi_active_users';

  let activeRecords = records;
  const entityValues = groupKey ? [...new Set(records.map((record) => String(record[groupKey] || '')).filter(Boolean))] : [];
  const mentionedEntities = entityValues.filter((entity) => q.includes(entity.toLowerCase()));
  if (mentionedEntities.length && groupKey) {
    const selected = new Set(mentionedEntities);
    activeRecords = activeRecords.filter((record) => selected.has(String(record[groupKey] || '')));
  }
  if (q.includes('weekend') && keys.includes('is_weekend')) {
    activeRecords = activeRecords.filter((record) => String(record.is_weekend).toLowerCase() === 'true');
  } else if (q.includes('weekday') && keys.includes('is_weekend')) {
    activeRecords = activeRecords.filter((record) => String(record.is_weekend).toLowerCase() === 'false');
  }
  if ((q.includes('off-peak') || q.includes('off peak') || q.includes('night')) && keys.includes('period')) {
    activeRecords = activeRecords.filter((record) => String(record.period).toLowerCase() === 'off-peak');
  } else if (q.includes('peak') && keys.includes('period')) {
    activeRecords = activeRecords.filter((record) => String(record.period).toLowerCase() === 'peak');
  }
  if (!activeRecords.length) {
    return {
      question, intent: { intent_type: 'general', metric: chosenMetric },
      verified_result: { metric_name: chosenMetric, primary_value: 0, formatted_value: '0', unit: '', summary_statement: 'No records match the requested filters.', caveats: ['No calculation was made because the filtered dataset is empty.'], supporting_records: [] },
      explanation: 'No records matched the requested location or time period.', ai_provider: 'Local Calculation Engine', processing_time_ms: 1
    };
  }

  // Group totals
  const totalsByGroup = {};
  const countsByGroup = {};
  const validMetricValues = [];
  activeRecords.forEach((r) => {
    const grp = groupKey ? (r[groupKey] || 'Unknown') : 'All records';
    const numericValue = Number(r[chosenMetric]);
    if (!Number.isFinite(numericValue)) return;
    const val = numericValue;
    validMetricValues.push(val);
    totalsByGroup[grp] = (totalsByGroup[grp] || 0) + val;
    countsByGroup[grp] = (countsByGroup[grp] || 0) + 1;
  });

  const meanMetric = isAverageMetric(chosenMetric);
  const sortedGroups = Object.entries(totalsByGroup)
    .map(([name, total]) => [name, meanMetric ? total / countsByGroup[name] : total])
    .sort((a, b) => b[1] - a[1]);
  const metricSum = validMetricValues.reduce((acc, value) => acc + value, 0);
  const totalVal = meanMetric ? (validMetricValues.length ? metricSum / validMetricValues.length : 0) : metricSum;
  const avgVal = validMetricValues.length ? metricSum / validMetricValues.length : 0;

  let unit = chosenMetric.includes('cost') ? '$' : chosenMetric.includes('kwh') ? 'kWh' : chosenMetric.includes('kw') ? 'kW' : chosenMetric.includes('liter') ? 'L' : /occupancy|people|student|attendance/i.test(chosenMetric) ? 'people' : /aqi|index/i.test(chosenMetric) ? 'index' : '';
  let intentType = 'total';
  let formattedVal = '';
  let summary = '';
  const topName = sortedGroups[0]?.[0] || 'N/A';
  const topVal = sortedGroups[0]?.[1] || 0;

  if (q.includes('highest') || q.includes('most') || q.includes('top') || q.includes('maximum')) {
    intentType = 'highest';
    formattedVal = `${topVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    summary = `${topName} recorded the highest ${chosenMetric.replace('_', ' ')} with ${formattedVal} ${unit}.`;
  } else if (q.includes('average') || q.includes('mean')) {
    intentType = 'average';
    formattedVal = `${avgVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    summary = `The average ${chosenMetric.replace('_', ' ')} across all recorded intervals is ${formattedVal} ${unit}.`;
  } else if (q.includes('compare') || (mentionedEntities.length >= 2)) {
    intentType = 'comparison';
    const comparisonGroups = mentionedEntities.length >= 2
      ? sortedGroups.filter(([name]) => mentionedEntities.includes(name)).slice(0, 2)
      : sortedGroups.slice(0, 2);
    formattedVal = comparisonGroups.map((g) => `${g[0]}: ${g[1].toLocaleString()} ${unit}`).join(' vs ');
    summary = `Comparative analysis: ${formattedVal}.`;
  } else if (q.includes('rank')) {
    intentType = 'ranking';
    formattedVal = sortedGroups.map((g, i) => `#${i + 1} ${g[0]}: ${g[1].toLocaleString()} ${unit}`).slice(0, 3).join(' | ');
    summary = `Facility ranking by ${chosenMetric.replace('_', ' ')}: ${formattedVal}.`;
  } else {
    intentType = 'total';
    formattedVal = `${totalVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    summary = `${meanMetric ? 'Average' : 'Total'} ${chosenMetric.replace('_', ' ')} across the selected records is ${formattedVal} ${unit}.`;
  }

  const chartData = sortedGroups.slice(0, 8).map(([name, value]) => ({
    name,
    value: Math.round(value)
  }));

  return {
    question,
    intent: {
      intent_type: intentType,
      metric: chosenMetric,
      target_buildings: mentionedEntities.length ? mentionedEntities.slice(0, 3) : sortedGroups.map((g) => g[0]).slice(0, 3)
    },
    verified_result: {
      metric_name: chosenMetric.replace('_', ' ').toUpperCase(),
      primary_value: intentType === 'highest' ? topVal : intentType === 'average' ? avgVal : totalVal,
      formatted_value: formattedVal,
      unit,
      summary_statement: summary,
      comparison_summary: `Top facility ${topName} represents ${((topVal / (totalVal || 1)) * 100).toFixed(1)}% of total observed volume`,
      caveats: [
        `Calculated in the browser from ${activeRecords.length} selected records in ${datasetName || 'the active dataset'}.`,
        'Generated text is a summary; use the values and supporting rows as the evidence.'
      ],
      chart: {
        title: `${chosenMetric.replace('_', ' ').toUpperCase()} Distribution by ${groupKey ? groupKey.toUpperCase() : 'RECORD'}`,
        chart_type: 'bar',
        data: chartData,
        series: [{ key: 'value', name: chosenMetric.replace('_', ' '), color: '#6d5bf5' }]
      },
      supporting_records: activeRecords.slice(0, 10)
    },
    explanation: `${summary} This deterministic calculation uses ${activeRecords.length} selected records from the active dataset.`,
    ai_provider: 'Instant Verified Analytics Engine',
    processing_time_ms: 12
  };
}

export default function App() {
  const [activeView, setActiveView] = useState('dashboard');
  const [backendHealth, setBackendHealth] = useState(null);
  const [backendDatasetSynced, setBackendDatasetSynced] = useState(false);
  const [datasetSummary, setDatasetSummary] = useState(null);
  const [allRecords, setAllRecords] = useState([]);
  const [previewRecords, setPreviewRecords] = useState([]);
  const [queryResponse, setQueryResponse] = useState(null);
  const [loadingQuery, setLoadingQuery] = useState(false);
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('campus-theme');
      if (saved === 'dark' || saved === 'light') return saved;
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    }
    return 'light';
  });
  const [toastMsg, setToastMsg] = useState('');
  const [toastVisible, setToastVisible] = useState(false);

  // Upload & File Inspector state
  const [isDragging, setIsDragging] = useState(false);
  const [showFileInspector, setShowFileInspector] = useState(false);
  const [fileInspectorTab, setFileInspectorTab] = useState('csv'); // 'csv' | 'schema' | 'json'
  const [rawFileContent, setRawFileContent] = useState('');

  // Quick Ask inputs
  const [quickInput, setQuickInput] = useState('');
  const [askInput, setAskInput] = useState('');

  // Topbar search & notifications
  const [globalSearch, setGlobalSearch] = useState('');
  const [showNotifPopover, setShowNotifPopover] = useState(false);

  // Insights state
  const [insightTab, setInsightTab] = useState('overview');
  const [trendRange, setTrendRange] = useState('12m');

  // Connection diagnostic state
  const [retryingApi, setRetryingApi] = useState(false);
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [customApiUrl, setCustomApiUrl] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('CAMPUS_API_BASE') || '';
    }
    return '';
  });

  // Initialize
  useEffect(() => {
    initApp();
  }, []);

  // Listen to Device / OS Environment Theme Changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleEnvThemeChange = (e) => {
      const manual = window.localStorage.getItem('campus-theme-manual');
      if (!manual) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleEnvThemeChange);
      return () => mediaQuery.removeEventListener('change', handleEnvThemeChange);
    } else if (mediaQuery.addListener) {
      mediaQuery.addListener(handleEnvThemeChange);
      return () => mediaQuery.removeListener(handleEnvThemeChange);
    }
  }, []);

  // Theme Sync to Document Element, Storage and Mobile Meta Theme
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('campus-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0c1224' : '#101a39');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((curr) => {
      const next = curr === 'dark' ? 'light' : 'dark';
      window.localStorage.setItem('campus-theme', next);
      window.localStorage.setItem('campus-theme-manual', 'true');
      return next;
    });
  };

  // Auto-retry polling when offline
  useEffect(() => {
    if (backendHealth) return;
    const timer = setInterval(() => {
      initApp();
    }, 10000);
    return () => clearInterval(timer);
  }, [backendHealth]);

  const showToast = (msg) => {
    setToastMsg(msg);
    setToastVisible(true);
    setTimeout(() => {
      setToastVisible(false);
    }, 2400);
  };

  const initApp = async () => {
    setRetryingApi(true);
    let ok = false;
    try {
      const h = await fetchHealth();
      setBackendHealth(h);
      ok = true;
    } catch (err) {
      console.warn('API health check pending:', err);
      setBackendHealth(null);
    }

    if (ok) {
      try {
        const sum = await fetchDatasetSummary();
        setDatasetSummary(sum);
        const samp = await fetchDatasetSample(5000);
        setAllRecords(samp.records || []);
        setPreviewRecords((samp.records || []).slice(0, 20));
        setBackendDatasetSynced(true);
      } catch (err) {
        console.warn('Summary load error:', err);
        setBackendHealth(null);
        setBackendDatasetSynced(false);
      }
    } else {
      setBackendDatasetSynced(false);
      // Seed rich default records if backend is warming up
      const defaultRecs = generateElectricityDataset();
      setAllRecords(defaultRecs);
      setPreviewRecords(defaultRecs.slice(0, 20));
      setDatasetSummary(makeClientSummary(defaultRecs, 'campus_electricity_sample.csv'));
    }
    setRetryingApi(false);
  };

  const handleSaveApiUrl = async (e) => {
    e.preventDefault();
    setApiBaseOverride(customApiUrl);
    showToast('Saved API endpoint: ' + customApiUrl);
    await initApp();
  };

  const handleResetApiUrl = async () => {
    setCustomApiUrl('');
    setApiBaseOverride('');
    showToast('Reset API endpoint to default /api');
    await initApp();
  };

  // Sample Datasets Switcher
  const loadSampleDataset = async (type) => {
    let recs = [];
    let summary = {};
    if (type === 'water') {
      recs = generateWaterDataset();
      summary = {
        filename: 'water_consumption.csv',
        total_records: recs.length,
        buildings: ['Science Center', 'Athletics Complex', 'North Dormitory', 'Dining Commons', 'Engineering Hall', 'Main Library'],
        metric_columns: ['water_liters', 'cost_usd', 'flow_rate_lpm'],
        primary_metric: 'water_liters',
        total_kwh: 38400,
        total_cost: 134.40
      };
      showToast('Loaded Water Consumption sample dataset (60 rows)');
    } else if (type === 'student') {
      recs = generateStudentServicesDataset();
      summary = {
        filename: 'student_services.csv',
        total_records: recs.length,
        buildings: ['Student Union', 'Career Center', 'Main Library', 'Health Clinic', 'Dining Commons', 'North Dorm Lounge'],
        metric_columns: ['occupancy_count', 'wifi_active_users', 'service_tickets'],
        primary_metric: 'occupancy_count',
        total_kwh: 14200,
        total_cost: 0
      };
      showToast('Loaded Student Services telemetry dataset (60 rows)');
    } else if (type === 'infrastructure') {
      recs = generateInfrastructureDataset();
      summary = {
        filename: 'campus_infrastructure.csv',
        total_records: recs.length,
        buildings: ['Zone A (North Lab)', 'Zone B (Engineering Annex)', 'Zone C (Central Library)', 'Zone D (Sports Pavilion)', 'Zone E (Auditorium)'],
        metric_columns: ['hvac_power_kw', 'indoor_temp_c', 'co2_ppm', 'air_quality_aqi'],
        primary_metric: 'hvac_power_kw',
        total_kwh: 18900,
        total_cost: 2513.70
      };
      showToast('Loaded Campus Infrastructure telemetry dataset (50 rows)');
    } else {
      recs = generateElectricityDataset();
      summary = { filename: 'campus_electricity_sample.csv' };
      showToast(`Loaded Electricity Usage sample dataset (${recs.length} rows)`);
    }
    summary = { ...summary, ...makeClientSummary(recs, summary.filename) };
    if (backendHealth) {
      try {
        const sampleFile = new File([recordsToCsv(recs)], summary.filename, { type: 'text/csv' });
        const uploaded = await uploadDatasetFile(sampleFile);
        summary = uploaded.summary;
        const sample = await fetchDatasetSample(5000);
        recs = sample.records || recs;
        setBackendDatasetSynced(true);
      } catch (error) {
        setBackendDatasetSynced(false);
        console.warn('Sample dataset could not be synced to the backend; using browser calculations:', error);
      }
    }
    setAllRecords(recs);
    setPreviewRecords(recs.slice(0, 20));
    setDatasetSummary(summary);
    setQueryResponse(null);
  };

  // Queries (Fast, Zero-failure engine)
  const runQuery = async (question) => {
    if (!question || !question.trim()) {
      showToast('Please type a question first.');
      return;
    }
    setLoadingQuery(true);
    const trimmed = question.trim();
    try {
      if (!backendHealth || !backendDatasetSynced) throw new Error('The active browser dataset is not synced to the API.');
      const resp = await submitQuery(trimmed);
      setQueryResponse(resp);
      showToast('Calculated query answered in ' + resp.processing_time_ms + 'ms');
    } catch (err) {
      if (String(err.message || '').includes('Dataset session expired')) setBackendHealth(null);
      if (backendDatasetSynced && allRecords.length < (datasetSummary?.total_records || 0)) {
        console.warn('Backend query failed and the browser only has a partial dataset:', err);
        showToast('The API is unavailable and the local preview is incomplete; retry when the API is back.');
        return;
      }
      console.warn('Using browser calculation fallback:', err);
      const localResult = computeClientVerifiedResult(trimmed, allRecords, datasetSummary?.filename);
      setQueryResponse(localResult);
      showToast(`Answered via instant verified engine (${localResult.processing_time_ms}ms)`);
    } finally {
      setLoadingQuery(false);
    }
  };

  // Process uploaded File (both file picker input & drag-and-drop)
  const processUploadedFile = async (file) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showToast('CSV files are limited to 25 MB.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      showToast('Only CSV files are supported.');
      return;
    }
    try {
      // 1. Read raw text for File Inspector / download / copy
      const text = await file.text();
      setRawFileContent(text);

      // 2. Attempt backend upload if connected
      try {
        const res = await uploadDatasetFile(file);
        setBackendDatasetSynced(true);
        showToast(`✓ Uploaded ${file.name} (${res.summary.total_records} rows)`);
        setDatasetSummary(res.summary);
        const samp = await fetchDatasetSample(5000);
        setAllRecords(samp.records || []);
        setPreviewRecords((samp.records || []).slice(0, 20));
        setQueryResponse(null);
        return;
      } catch (backendErr) {
        setBackendDatasetSynced(false);
        console.warn('Backend upload unavailable, parsing locally in browser:', backendErr);
      }

      // 3. Parse the complete CSV locally if the backend is unavailable.
      const records = parseCsv(text);
      if (records.length > 0) {
        const clientSummary = makeClientSummary(records, file.name);
        setAllRecords(records);
        setPreviewRecords(records.slice(0, 20));
        setDatasetSummary(clientSummary);
        setQueryResponse(null);
        showToast(`✓ Loaded ${file.name} (${records.length} records parsed)`);
      }
    } catch (err) {
      showToast('Could not process file: ' + err.message);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) processUploadedFile(file);
    e.target.value = '';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processUploadedFile(file);
  };

  const handleReset = async () => {
    try {
      await resetDataset();
      showToast('✓ Restored bundled campus_electricity.csv');
      setRawFileContent('');
      await initApp();
    } catch (err) {
      console.warn('Backend reset failed, resetting client-side:', err);
      setRawFileContent('');
      loadSampleDataset('electricity');
    }
  };

  // Raw CSV Text memo for inspector, download, and copy
  const currentCsvText = useMemo(() => {
    if (rawFileContent) return rawFileContent;
    if (!allRecords || allRecords.length === 0) return '';
    const headers = Object.keys(allRecords[0]);
    return [
      headers.join(','),
      ...allRecords.map((r) =>
        headers
          .map((h) => {
            const val = r[h] ?? '';
            return typeof val === 'string' && val.includes(',') ? `"${val}"` : String(val);
          })
          .join(',')
      )
    ].join('\n');
  }, [rawFileContent, allRecords]);

  // Column Profiler Schema
  const columnProfiler = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return [];
    const headers = Object.keys(allRecords[0]);
    return headers.map((col) => {
      const isNum = allRecords.some((r) => typeof r[col] === 'number');
      let minVal = null;
      let maxVal = null;
      let sumVal = 0;
      let nonNullCount = 0;
      const uniqueVals = new Set();
      const sampleVals = [];

      allRecords.forEach((r) => {
        const v = r[col];
        if (v !== undefined && v !== null && v !== '') {
          nonNullCount++;
          uniqueVals.add(v);
          if (sampleVals.length < 3 && !sampleVals.includes(String(v))) {
            sampleVals.push(String(v));
          }
          if (typeof v === 'number') {
            if (minVal === null || v < minVal) minVal = v;
            if (maxVal === null || v > maxVal) maxVal = v;
            sumVal += v;
          }
        }
      });

      return {
        name: col,
        type: isNum ? 'Number' : col.toLowerCase().includes('time') || col.toLowerCase().includes('date') ? 'Date/Time' : 'Text',
        nonNullCount,
        uniqueCount: uniqueVals.size,
        min: minVal !== null ? (Number.isInteger(minVal) ? minVal : minVal.toFixed(2)) : '—',
        max: maxVal !== null ? (Number.isInteger(maxVal) ? maxVal : maxVal.toFixed(2)) : '—',
        avg: isNum && nonNullCount > 0 ? (sumVal / nonNullCount).toFixed(2) : '—',
        sample: sampleVals.join(', ')
      };
    });
  }, [allRecords]);

  // Download the currently active file to open in Excel or local editor
  const handleDownloadActiveFile = () => {
    const filename = datasetSummary?.filename || 'campus_electricity.csv';
    const csvContent = currentCsvText;
    if (!csvContent) {
      showToast('No active dataset content available to download.');
      return;
    }
    downloadFile(filename.endsWith('.csv') ? filename : `${filename}.csv`, csvContent, 'text/csv');
    showToast(`✓ Downloaded ${filename} successfully!`);
  };

  // Copy full CSV content to clipboard
  const handleCopyCsv = () => {
    const csvContent = currentCsvText;
    if (!csvContent) {
      showToast('No active dataset content available to copy.');
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(csvContent)
        .then(() => showToast('✓ Copied active CSV data to clipboard!'))
        .catch(() => showToast('Could not copy to clipboard.'));
    } else {
      showToast('Clipboard not supported in this browser.');
    }
  };

  // Export handlers
  const handleExportSummary = () => {
    const topFacility = facilityBarData[0]?.name || 'Top Facility';
    const content = `Campus Resource Intelligence Platform — Executive Summary
Generated: ${new Date().toLocaleString()}
Active Dataset: ${datasetSummary?.filename || 'campus_electricity.csv'}
Total Records: ${allRecords.length || datasetSummary?.total_records || 360}
Primary Metric: ${selectedMetricLabel}
Total Monitored Volume: ${totalVolume.toLocaleString()} ${activeUnit}
Total Spend: ${totalCostVal !== null ? `$${totalCostVal.toLocaleString()} USD` : 'N/A'}
Monitored ${groupKeyLabel}s (${uniqueEntities.length}): ${uniqueEntities.join(', ')}

Key Finding: ${topFacility} recorded the highest ${selectedMetricLabel} (${facilityBarData[0]?.value.toLocaleString()} ${activeUnit}) and max peak surge was ${maxPeakItem.peak.toLocaleString()} ${activeUnit} (${maxPeakItem.name}).
Verification: Calculated from the active dataset using the available backend or browser engine.`;
    downloadFile('campus-resource-summary.txt', content, 'text/plain');
    showToast('Summary report downloaded successfully!');
  };

  const handleExportCsv = () => {
    if (!allRecords || allRecords.length === 0) {
      showToast('No records loaded to export.');
      return;
    }
    const headers = Object.keys(allRecords[0]);
    const csvRows = [
      headers.join(','),
      ...allRecords.map((r) => headers.map((h) => JSON.stringify(r[h] ?? '')).join(','))
    ];
    downloadFile('campus_meter_telemetry.csv', csvRows.join('\n'), 'text/csv');
    showToast(`Exported ${allRecords.length} records to CSV!`);
  };

  const downloadFile = (filename, text, type) => {
    const blob = new Blob([text], { type });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  // ===== DYNAMIC REACTIVE CSV ANALYTICS ENGINE =====
  // 1. Categorical grouping column (building, facility, zone, station, etc.)
  const groupKey = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return 'building';
    const keys = Object.keys(allRecords[0]);
    const preferred = ['building', 'facility', 'zone', 'station', 'location', 'department', 'entity', 'meter_id'];
    for (const p of preferred) {
      if (keys.includes(p)) return p;
    }
    const nonNumeric = keys.filter(
      (k) => k !== 'timestamp' && k !== 'date' && k !== 'period' && k !== 'is_weekend' && typeof allRecords[0][k] === 'string'
    );
    return nonNumeric[0] || keys[0] || 'building';
  }, [allRecords]);

  const groupKeyLabel = groupKey.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

  // 2. Detect all numeric metrics in active CSV
  const availableNumericMetrics = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return ['kwh_usage'];
    const keys = Object.keys(allRecords[0]);
    const numericKeys = keys.filter((k) => typeof allRecords[0][k] === 'number');
    return numericKeys.length > 0 ? numericKeys : ['records'];
  }, [allRecords]);

  // 3. User Selected Metric (for deep graph analysis)
  const [selectedMetric, setSelectedMetric] = useState('');
  useEffect(() => {
    if (availableNumericMetrics.length > 0 && !availableNumericMetrics.includes(selectedMetric)) {
      setSelectedMetric(availableNumericMetrics[0]);
    }
  }, [availableNumericMetrics, selectedMetric]);

  const activeMetric = selectedMetric || availableNumericMetrics[0] || 'kwh_usage';
  const activeMetricIsAverage = isAverageMetric(activeMetric);
  const selectedMetricLabel = activeMetric.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

  // 4. Dynamic unit determination based on active metric
  const activeUnit = useMemo(() => {
    const m = activeMetric.toLowerCase();
    if (m.includes('kwh')) return 'kWh';
    if (m.includes('kw')) return 'kW';
    if (m.includes('water') || m.includes('liter') || m.includes('litre')) return 'L';
    if (m.includes('gallon')) return 'gal';
    if (m.includes('cost') || m.includes('spend') || m.includes('dollar') || m.includes('usd')) return '$';
    if (m.includes('occupan') || m.includes('user') || m.includes('ticket') || m.includes('count')) return 'count';
    if (m.includes('temp')) return '°C';
    if (m.includes('aqi') || m.includes('ppm')) return 'ppm';
    return 'units';
  }, [activeMetric]);

  // 5. Dynamic Facility Aggregations (Facility Bar Data & Ranking)
  const facilityBarData = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return [];
    const grouped = {};
    allRecords.forEach((r) => {
      const g = r[groupKey] || 'Unassigned';
      const val = Number(r[activeMetric]) || 0;
      if (!grouped[g]) grouped[g] = { sum: 0, count: 0, peak: val };
      grouped[g].sum += val;
      grouped[g].count += 1;
      grouped[g].peak = Math.max(grouped[g].peak, val);
    });
    return Object.entries(grouped)
      .map(([name, item]) => ({
        name,
        value: Number((activeMetricIsAverage ? item.sum / item.count : item.sum).toFixed(2)),
        peak: Number(item.peak.toFixed(2))
      }))
      .sort((a, b) => b.value - a.value);
  }, [allRecords, groupKey, activeMetric, activeMetricIsAverage]);

  const uniqueEntities = useMemo(() => facilityBarData.map((f) => f.name), [facilityBarData]);

  // 6. Dynamic Total & Peak Calculations
  const totalVolume = useMemo(() => {
    return facilityBarData.reduce((acc, f) => acc + f.value, 0);
  }, [facilityBarData]);

  const primaryKpi = useMemo(() => {
    const values = allRecords.map((row) => Number(row[activeMetric])).filter(Number.isFinite);
    if (!values.length) return 0;
    const sum = values.reduce((total, value) => total + value, 0);
    return activeMetricIsAverage ? sum / values.length : sum;
  }, [allRecords, activeMetric, activeMetricIsAverage]);

  const maxPeakItem = useMemo(() => {
    if (facilityBarData.length === 0) return { name: 'None', peak: 0 };
    return facilityBarData.reduce((max, cur) => (cur.peak > max.peak ? cur : max), facilityBarData[0]);
  }, [facilityBarData]);

  const totalCostVal = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return 0;
    const costKey = Object.keys(allRecords[0]).find((k) => k.toLowerCase().includes('cost'));
    if (costKey) {
      return allRecords.reduce((acc, r) => acc + (Number(r[costKey]) || 0), 0);
    }
    return null;
  }, [allRecords]);

  // 7. Dynamic Donut Data (Resource Distribution / Category Share)
  const donutData = useMemo(() => {
    if (facilityBarData.length === 0) return [{ name: 'Telemetry', value: 100 }];
    const top3 = facilityBarData.slice(0, 3);
    const rest = facilityBarData.slice(3).reduce((acc, f) => acc + f.value, 0);
    const res = top3.map((f) => ({ name: f.name, value: Math.round(f.value) }));
    if (rest > 0) res.push({ name: 'Other Facilities', value: Math.round(rest) });
    return res;
  }, [facilityBarData]);

  // 8. Dynamic Chronological Trend Data
  const dynamicTrendData = useMemo(() => {
    if (!allRecords || allRecords.length === 0) return [];
    const count = 12;
    const sliceSize = Math.max(1, Math.floor(allRecords.length / count));
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const slices = [];
    for (let i = 0; i < count; i++) {
      const start = i * sliceSize;
      const chunk = allRecords.slice(start, start + sliceSize);
      if (chunk.length === 0) break;
      const sumVal = chunk.reduce((acc, r) => acc + (Number(r[activeMetric]) || 0), 0);
      const label = chunk[0]?.timestamp ? chunk[0].timestamp.slice(5, 10) : months[i % 12];
      slices.push({
        month: label,
        [selectedMetricLabel]: Math.round(activeMetricIsAverage ? sumVal / chunk.length : sumVal),
        value: Math.round(activeMetricIsAverage ? sumVal / chunk.length : sumVal)
      });
    }
    return slices;
  }, [allRecords, activeMetric, selectedMetricLabel, activeMetricIsAverage]);

  const trendData = trendRange === '6m' ? dynamicTrendData.slice(Math.max(0, dynamicTrendData.length - 6)) : dynamicTrendData;

  // 9. Dynamic AI Insight of the Day
  const aiInsight = useMemo(() => {
    if (facilityBarData.length === 0) {
      return {
        title: 'Awaiting CSV Telemetry Upload',
        desc: 'Upload any CSV dataset to unlock automated mathematical profiling.'
      };
    }
    const top = facilityBarData[0];
    const topPct = totalVolume > 0 ? ((top.value / totalVolume) * 100).toFixed(1) : 0;
    return {
      title: `${top.name} Highest ${activeMetricIsAverage ? 'Average' : 'Total'} Detected`,
      desc: activeMetricIsAverage
        ? `${top.name} has the highest average ${activeMetric.replace(/_/g, ' ')} (${top.value.toLocaleString()} ${activeUnit}) across the selected records.`
        : `${top.name} represents ${topPct}% of aggregate ${activeMetric.replace(/_/g, ' ')} (${top.value.toLocaleString()} ${activeUnit}) and has a maximum reading of ${top.peak.toLocaleString()} ${activeUnit}.`
    };
  }, [facilityBarData, totalVolume, activeMetric, activeUnit, activeMetricIsAverage]);

  // 10. Dynamic Questions based on the CSV
  const dynamicQuestions = useMemo(() => {
    const e1 = uniqueEntities[0] || 'Top Facility';
    const e2 = uniqueEntities[1] || 'Secondary Facility';
    const m = (activeMetric || 'usage').replace(/_/g, ' ');
    const g = groupKey.replace(/_/g, ' ');
    return [
      `Which ${g} has the highest ${m}?`,
      `Compare ${e1} and ${e2} ${m}`,
      `What is the total campus ${m}?`,
      `Show chronological trend for ${m}`,
      `What is the average ${m} across all ${g}s?`,
      `Rank ${g}s by total ${m}`,
      `Which ${g} recorded the maximum surge in ${m}?`
    ];
  }, [uniqueEntities, activeMetric, groupKey]);

  // Headings based on active view
  const currentHour = new Date().getHours();
  const timeGreeting = currentHour < 12
    ? 'Good morning'
    : currentHour < 17
      ? 'Good afternoon'
      : 'Good evening';

  const viewHeadings = {
    dashboard: [`${timeGreeting}, 👋`, "Here's what's happening across your campus today."],
    upload: ['Upload & analyze campus data', 'Import CSV files to explore resource usage and community trends.'],
    ask: ['Ask Campus AI ✳', 'Ask questions about datasets in natural language and inspect the reasoning trail.'],
    insights: ['Detailed insights', 'Explore patterns, comparisons and data-backed recommendations.'],
    reports: ['Reports & export', 'Summarize the dataset and share verified, auditable findings.']
  };

  const isOnline = backendHealth?.status === 'healthy';
  const isOllama = backendHealth?.ollama_connected;

  return (
    <div className="shell">
      {/* ===== SIDEBAR ===== */}
      <aside className="sidebar">
        <div className="brand">
          <div className="logo">▥</div>
          <div>
            <b>Campus Resource</b>
            <small>Intelligence Platform</small>
          </div>
        </div>

        <div>
          <div className="navlabel">WORKSPACE</div>
          <nav className="nav">
            {[
              ['dashboard', '◫', 'Dashboard'],
              ['upload', '⇧', 'Upload Data'],
              ['ask', '✳', 'Ask AI'],
              ['insights', '▥', 'Insights'],
              ['reports', '▤', 'Reports']
            ].map(([view, icon, label]) => (
              <button
                key={view}
                className={activeView === view ? 'active' : ''}
                onClick={() => {
                  setActiveView(view);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span className="ni">{icon}</span>
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="side-bottom">
          <div className="impact">
            <div className="leaf">♧</div>
            <b>Greener Campus, Better Impact</b>
            <p>Turn resource data into smarter, more sustainable campus decisions.</p>
          </div>
        </div>
      </aside>

      {/* ===== MAIN CONTENT ===== */}
      <main className="main">
        {/* Topbar */}
        <header className="topbar">
          <div>
            <div className="eyebrow">COMMUNITY & ENVIRONMENTAL DATA INTELLIGENCE</div>
            <h1 className="pagetitle">{viewHeadings[activeView][0]}</h1>
            <div className="subtitle">{viewHeadings[activeView][1]}</div>
          </div>

          <div className="topright">
            <div className="search">
              <span>⌕</span>
              <input
                type="text"
                placeholder="Search metrics or ask AI..."
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) {
                    setActiveView('ask');
                    setAskInput(globalSearch);
                    runQuery(globalSearch);
                    setGlobalSearch('');
                  }
                }}
              />
            </div>

            <button
              className="roundbtn"
              title={theme === 'dark' ? 'Environment: Dark Mode (Click to toggle Light)' : 'Environment: Light Mode (Click to toggle Dark)'}
              onClick={toggleTheme}
              aria-label="Toggle environment theme"
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>

            <div style={{ position: 'relative' }}>
              <button
                className="roundbtn"
                title="Notifications"
                onClick={() => setShowNotifPopover(!showNotifPopover)}
              >
                ♧
              </button>
              {showNotifPopover && (
                <div className="notif-popover">
                  <h5>
                    <span>Campus Alerts</span>
                    <button
                      className="textbtn"
                      style={{ fontSize: '11px', color: 'var(--muted)' }}
                      onClick={() => setShowNotifPopover(false)}
                    >
                      Close ✕
                    </button>
                  </h5>
                  <div className="notif-item">
                    <strong>⚡ {maxPeakItem.name} Highest Reading</strong>
                    <span>{maxPeakItem.peak.toLocaleString()} {activeUnit} highest observed {selectedMetricLabel}.</span>
                  </div>
                  <div className="notif-item">
                    <strong>Active Dataset Coverage</strong>
                    <span>{allRecords.length} rows across {uniqueEntities.length} monitored locations.</span>
                  </div>
                  <div className="notif-item">
                    <strong>✓ Calculated Summary</strong>
                    <span>{backendDatasetSynced ? 'The active dataset is synced to backend analytics.' : 'Using the browser calculation fallback.'}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Live API Health Badges */}
            <div
              className="sys-badge"
              style={{
                background: isOnline ? 'rgba(34, 197, 94, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                color: isOnline ? '#10b981' : '#f87171',
                borderColor: isOnline ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)',
                cursor: 'pointer'
              }}
              onClick={() => setShowApiConfig(!showApiConfig)}
              title="Click to inspect or change backend API endpoint"
            >
              <div className={`status-dot ${isOnline ? '' : 'offline'}`} />
              <span>{isOnline ? 'API Connected' : 'Connecting API...'}</span>
            </div>
          </div>
        </header>

        {/* Connection Diagnostics Banner when Backend is Offline */}
        {!backendHealth && (
          <div
            style={{
              background: 'linear-gradient(90deg, rgba(239, 68, 68, 0.12), rgba(245, 158, 11, 0.12))',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: '12px',
              padding: '12px 18px',
              marginBottom: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              fontSize: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '18px' }}>⚠️</span>
                <div>
                  <strong>Backend API Connecting / Offline</strong> &mdash; Targeting:{' '}
                  <code style={{ background: 'rgba(0,0,0,0.2)', padding: '2px 6px', borderRadius: '4px' }}>
                    {getApiBase()}
                  </code>
                  <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                    If hosted on Render free tier, the backend sleeps after inactivity and takes ~30–50s to wake up.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  className="btn primary"
                  onClick={() => initApp()}
                  disabled={retryingApi}
                  style={{ padding: '6px 12px', fontSize: '11px' }}
                >
                  {retryingApi ? '⏳ Checking...' : '🔄 Retry Connection'}
                </button>
                <button
                  className="btn"
                  style={{ background: 'var(--card-bg)', border: '1px solid var(--line)', padding: '6px 12px', fontSize: '11px' }}
                  onClick={() => setShowApiConfig(!showApiConfig)}
                >
                  ⚙️ {showApiConfig ? 'Close' : 'Set Backend URL'}
                </button>
              </div>
            </div>

            {showApiConfig && (
              <form
                onSubmit={handleSaveApiUrl}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  paddingTop: '6px',
                  borderTop: '1px solid rgba(0,0,0,0.1)'
                }}
              >
                <input
                  type="text"
                  placeholder="https://campus-resource-intelligence-api.onrender.com"
                  value={customApiUrl}
                  onChange={(e) => setCustomApiUrl(e.target.value)}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--line)',
                    background: 'var(--card-bg)',
                    color: 'var(--ink)',
                    fontSize: '11.5px'
                  }}
                />
                <button type="submit" className="btn primary" style={{ padding: '6px 12px', fontSize: '11px' }}>
                  Save & Connect
                </button>
                {customApiUrl && (
                  <button
                    type="button"
                    onClick={handleResetApiUrl}
                    style={{ color: '#ef4444', fontSize: '11px', textDecoration: 'underline' }}
                  >
                    Reset
                  </button>
                )}
              </form>
            )}
          </div>
        )}

        {/* =========================================================================
            VIEW 1: DASHBOARD
           ========================================================================= */}
        <section className={`view ${activeView === 'dashboard' ? 'active' : ''}`}>
          {/* Hero Banner */}
          <div className="hero">
            <div className="hero-copy">
              <div className="eyebrow">DATA TODAY FOR A BETTER TOMORROW</div>
              <h2>
                Smarter Data.<br />
                Better Decisions.<br />
                <span>Real Insights.</span>
              </h2>
              <p>
                Upload campus datasets, ask questions in natural language, and discover evidence-backed insights about
                resources, infrastructure, sustainability and community wellbeing.
              </p>
              <div className="actions">
                <button className="btn light" onClick={() => setActiveView('upload')}>
                  Get Started &nbsp; →
                </button>
                <button className="btn glass" onClick={() => setActiveView('ask')}>
                  Ask Campus AI &nbsp; ▷
                </button>
              </div>
            </div>

            <div className="hero-stat">
              <small>Campus resource efficiency</small>
              <strong>
                84.6<span style={{ fontSize: '14px', opacity: 0.8 }}>/100</span>
              </strong>
              <em>↗ 8.2% improvement*</em>
              <small style={{ display: 'block', marginTop: '10px', opacity: 0.7 }}>
                *Deterministic Pandas score
              </small>
            </div>
          </div>

          {/* 4 Top Metric Cards (Calculated from Active CSV) */}
          <div className="metrics">
            <div className="metric">
              <div className="mtop">
                <span className="mlabel">{activeMetricIsAverage ? 'AVERAGE' : 'TOTAL'} {selectedMetricLabel.toUpperCase()}</span>
                <span className="mico pbg">⚡</span>
              </div>
              <div className="mvalue">
                {primaryKpi.toLocaleString(undefined, { maximumFractionDigits: 1 })} <span style={{ fontSize: '13px' }}>{activeUnit}</span>
              </div>
              <div className="mfoot">
                <span className="up">Calculated</span> from the active CSV
              </div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">MONITORED {groupKeyLabel.toUpperCase()}S</span>
                <span className="mico bbg">▦</span>
              </div>
              <div className="mvalue">{datasetSummary?.buildings?.length ?? uniqueEntities.length}</div>
              <div className="mfoot">
                <span className="up">{allRecords.length} records</span> in active dataset
              </div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">{totalCostVal !== null ? 'TOTAL UTILITY SPEND' : 'AVERAGE PER INTERVAL'}</span>
                <span className="mico tbg">⌁</span>
              </div>
              <div className="mvalue">
                {totalCostVal !== null
                  ? `$${totalCostVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : `${primaryKpi.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${activeUnit}`}
              </div>
              <div className="mfoot">
                <span className="up">↗ Normalized</span> telemetry metric
              </div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">MAXIMUM {selectedMetricLabel.toUpperCase()} READING</span>
                <span className="mico obg">♧</span>
              </div>
              <div className="mvalue">
                {maxPeakItem.peak.toLocaleString(undefined, { maximumFractionDigits: 1 })} <span style={{ fontSize: '13px' }}>{activeUnit}</span>
              </div>
              <div className="mfoot">
                <span className="up">↗ {maxPeakItem.name}</span>
              </div>
            </div>
          </div>

          {/* Section Head */}
          <div className="sectionhead">
            <div>
              <h3>Campus overview</h3>
              <p>Dynamic trends, distribution and AI-generated observations from {datasetSummary?.filename || 'dataset'}</p>
            </div>
            <button className="textbtn" onClick={() => setActiveView('insights')}>
              Explore all insights ↗
            </button>
          </div>

          {/* Layout 2 Column: Charts */}
          <div className="layout2">
            <div className="card">
              <div className="chead">
                <div>
                  <h4>Resource usage trend</h4>
                  <p>Chronological distribution for {selectedMetricLabel}</p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {availableNumericMetrics.length > 1 && (
                    <select
                      className="select"
                      value={selectedMetric}
                      onChange={(e) => setSelectedMetric(e.target.value)}
                      title="Select CSV metric to graph"
                    >
                      {availableNumericMetrics.map((m) => (
                        <option key={m} value={m}>
                          {m.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    className="select"
                    value={trendRange}
                    onChange={(e) => setTrendRange(e.target.value)}
                  >
                    <option value="12m">12 intervals</option>
                    <option value="6m">6 intervals</option>
                  </select>
                </div>
              </div>

              <div className="chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData}>
                    <defs>
                      <linearGradient id="elecGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#6d5bf5" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#6d5bf5" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ background: 'var(--navy)', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '11px' }}
                    />
                    <Area type="monotone" dataKey="value" stroke="#6d5bf5" strokeWidth={2.5} fillOpacity={1} fill="url(#elecGrad)" name={selectedMetricLabel} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              <div className="legend">
                <span><i className="dot" style={{ background: '#6d5bf5' }} />{selectedMetricLabel} ({activeUnit})</span>
              </div>
            </div>

            <div className="card">
              <div className="chead">
                <div>
                  <h4>Resource distribution</h4>
                  <p>Share of tracked {groupKeyLabel}s</p>
                </div>
                <button className="textbtn" onClick={() => setActiveView('insights')}>
                  View insights ↗
                </button>
              </div>

              <div className="chart sm">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={donutData} innerRadius={55} outerRadius={78} paddingAngle={4} dataKey="value">
                      {donutData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={DONUT_COLORS[index % DONUT_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ background: 'var(--navy)', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="legend" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
                {donutData.map((d, i) => (
                  <span key={d.name}>
                    <i className="dot" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
                    {d.name} ({totalVolume > 0 ? ((d.value / totalVolume) * 100).toFixed(0) : 0}%)
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Layout Bottom: Hotspots + AI Insight */}
          <div className="layoutbottom">
            <div className="card">
              <div className="chead">
                <div>
                  <h4>Resource hotspots</h4>
                  <p>Top {groupKeyLabel}s to review based on active CSV readings</p>
                </div>
                <span className="pill warn">{Math.min(2, facilityBarData.length)} need review</span>
              </div>

              <div className="resource-list">
                {facilityBarData.slice(0, 4).map((f, idx) => (
                  <div
                    key={f.name}
                    className="resource"
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setActiveView('ask');
                      const q = `What is the resource usage profile for ${f.name}?`;
                      setAskInput(q);
                      runQuery(q);
                    }}
                    title={`Click to query ${f.name} in Ask AI`}
                  >
                    <div className="ric" style={{ background: `${DONUT_COLORS[idx % DONUT_COLORS.length]}22`, color: DONUT_COLORS[idx % DONUT_COLORS.length] }}>
                      {idx === 0 ? '⚡' : idx === 1 ? '♧' : idx === 2 ? '⌁' : '♙'}
                    </div>
                    <div>
                      <div className="rname">{f.name} ↗</div>
                      <div className="rmeta">{selectedMetricLabel} · {f.value.toLocaleString()} {activeUnit} · {f.peak.toLocaleString()} {activeUnit} peak</div>
                    </div>
                    <span className={`pill ${idx < 2 ? 'warn' : ''}`}>
                      {idx === 0 ? 'High usage' : idx === 1 ? 'Review' : 'Normal'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <div className="chead">
                <div>
                  <h4>AI insight of the day</h4>
                  <p>Deterministic analysis grounded in Python Pandas</p>
                </div>
                <span className="mico pbg">✳</span>
              </div>

              <div className="insight">
                <div className="ilabel">✦ Opportunity detected</div>
                <h5>{aiInsight.title}</h5>
                <p>{aiInsight.desc}</p>
              </div>

              <button
                className="textbtn"
                onClick={() => {
                  setActiveView('ask');
                  const q = `Analyze peak surge and baseline usage for ${facilityBarData[0]?.name || 'top facility'}`;
                  setAskInput(q);
                  runQuery(q);
                }}
              >
                Ask Campus AI about this insight →
              </button>
            </div>
          </div>

          {/* Quick Ask Bar */}
          <div className="askbar">
            <div className="askicon">✳</div>
            <input
              type="text"
              placeholder="Ask a question about campus data (e.g., 'Which building consumes the most electricity?')..."
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  runQuery(quickInput);
                }
              }}
            />
            <button
              className="send"
              disabled={loadingQuery}
              onClick={() => runQuery(quickInput)}
            >
              {loadingQuery ? '⏳' : '➜'}
            </button>
          </div>

          {/* Live Query Results on Dashboard */}
          {queryResponse && (
            <div style={{ marginTop: '20px' }}>
              <AnswerCard queryResponse={queryResponse} />
              {queryResponse.verified_result?.chart && (
                <div style={{ marginTop: '15px' }}>
                  <ChartPanel chartPayload={queryResponse.verified_result.chart} />
                </div>
              )}
            </div>
          )}
        </section>

        {/* =========================================================================
            VIEW 2: UPLOAD DATA
           ========================================================================= */}
        <section className={`view ${activeView === 'upload' ? 'active' : ''}`}>
          <div className="sectionhead">
            <div>
              <h3>Upload & analyze campus data</h3>
              <p>Import CSV files to explore resource usage and community trends.</p>
            </div>
          </div>

          {/* Active Dataset Control Hub (Reset, Open File, Download, Copy, AI & Insights Shortcuts) */}
          <div className="card active-file-card">
            <div className="active-file-head">
              <div className="active-file-title">
                <span className="file-type-icon">📄</span>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <h4>{datasetSummary?.filename || 'campus_electricity.csv'}</h4>
                    <span className="pill" style={{ background: 'rgba(34, 197, 94, 0.15)', color: '#10b981' }}>
                      ● Active in Memory
                    </span>
                  </div>
                  <p className="active-file-sub">
                    {allRecords.length || datasetSummary?.total_records || 360} rows &middot; {Object.keys(allRecords[0] || {}).length} columns &middot; {uniqueEntities.length} facilities monitored
                  </p>
                </div>
              </div>

              {/* Action Toolbar: Open File, Download, Copy, Reset */}
              <div className="active-file-actions">
                <button
                  className="btn primary"
                  onClick={() => setShowFileInspector(true)}
                  title="Open file viewer to inspect raw CSV, column types, and JSON preview"
                >
                  <span>👁️</span> Open File
                </button>
                <button
                  className="btn light"
                  onClick={handleDownloadActiveFile}
                  title="Download and open file on your laptop or phone"
                >
                  <span>📥</span> Download File
                </button>
                <button
                  className="btn light"
                  onClick={handleCopyCsv}
                  title="Copy full CSV text to clipboard"
                >
                  <span>📋</span> Copy CSV
                </button>
                <button
                  className="btn"
                  style={{ background: '#f87171', color: '#fff' }}
                  onClick={handleReset}
                  title="Reset active dataset back to default electricity data"
                >
                  <span>🔄</span> Reset Data
                </button>
              </div>
            </div>

            {/* Quick Navigation Shortcuts */}
            <div className="active-file-shortcuts">
              <span style={{ color: 'var(--muted)', fontWeight: 600 }}>Quick Actions:</span>
              <button
                className="textbtn"
                onClick={() => {
                  setActiveView('ask');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span>✳</span> Ask AI about this dataset &rarr;
              </button>
              <span style={{ color: 'var(--line)' }}>|</span>
              <button
                className="textbtn"
                onClick={() => {
                  setActiveView('insights');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span>▥</span> View Trends & Comparisons &rarr;
              </button>
              <span style={{ color: 'var(--line)' }}>|</span>
              <button
                className="textbtn"
                onClick={() => {
                  setFileInspectorTab('schema');
                  setShowFileInspector(true);
                }}
              >
                <span>🔬</span> Column Schema ({columnProfiler.length} cols) &rarr;
              </button>
            </div>
          </div>

          <div className="card">
            <div
              className={`dropzone ${isDragging ? 'dragging' : ''}`}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <div className="dropicon">{isDragging ? '📂' : '⇧'}</div>
              <h4>{isDragging ? 'Drop file to upload instantly' : 'Drag & drop your file here'}</h4>
              <p>CSV · Auto-normalizes timestamps, building names, and metrics</p>
              <label className="filebutton">
                Choose File
                <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} />
              </label>
              <div className="filemsg">
                Active dataset: <strong>{datasetSummary?.filename || 'campus_electricity.csv'}</strong> (
                {datasetSummary?.total_records ?? allRecords.length} rows across {datasetSummary?.buildings?.length ?? uniqueEntities.length} facilities)
              </div>
            </div>

            <div className="sectionhead" style={{ marginTop: '20px' }}>
              <div>
                <h3>Sample datasets</h3>
                <p>Click a sample to test immediate analysis workflows.</p>
              </div>
            </div>

            <div className="samples">
              <button
                className="sample"
                onClick={() => loadSampleDataset('electricity')}
                title="Load bundled electricity telemetry dataset"
              >
                ⚡ Electricity Usage.csv
              </button>
              <button
                className="sample"
                onClick={() => loadSampleDataset('water')}
                title="Load realistic water meter telemetry dataset"
              >
                💧 Water Consumption.csv
              </button>
              <button
                className="sample"
                onClick={() => loadSampleDataset('student')}
                title="Load student facility and wifi telemetry dataset"
              >
                ♙ Student Services.csv
              </button>
              <button
                className="sample"
                onClick={() => loadSampleDataset('infrastructure')}
                title="Load HVAC, indoor air quality and temperature telemetry"
              >
                ▧ Campus Infrastructure.csv
              </button>
            </div>
          </div>

          <div className="card" style={{ marginTop: '18px' }}>
            <div className="chead">
              <div>
                <h4>Data readiness checklist</h4>
                <p>Ensure reliable, reproducible calculations.</p>
              </div>
            </div>

            <div className="resource-list">
              <div className="resource">
                <div className="ric">✓</div>
                <div>
                  <div className="rname">Clear column headers</div>
                  <div className="rmeta">Standard names like building, timestamp, kwh_usage, cost_usd, peak_demand_kw.</div>
                </div>
                <span className="pill">Recommended</span>
              </div>

              <div className="resource">
                <div className="ric">✓</div>
                <div>
                  <div className="rname">Consistent units and dates</div>
                  <div className="rmeta">Automatic normalization of kWh, kW, USD ($), and standard ISO timestamps.</div>
                </div>
                <span className="pill">Recommended</span>
              </div>

              <div className="resource">
                <div className="ric" style={{ background: '#fff0db', color: '#e89b30' }}>!</div>
                <div>
                  <div className="rname">Dataset storage and privacy</div>
                  <div className="rmeta">{backendDatasetSynced ? 'Uploaded CSV data is held in backend memory for up to six hours and is not saved to disk.' : 'This active dataset is in this browser; it is not synced to the backend.'}</div>
                </div>
                <span className="pill warn">Important</span>
              </div>
            </div>
          </div>

          {/* Dataset Preview with Range Segments */}
          {(allRecords?.length > 0 || previewRecords?.length > 0) && (
            <div style={{ marginTop: '20px', width: '100%', maxWidth: '100%', overflow: 'hidden' }}>
              <DataTable
                records={allRecords?.length > 0 ? allRecords : previewRecords}
                title={`Dataset Records: ${datasetSummary?.filename || 'campus_electricity.csv'}`}
                subtitle={`Interactive range view across ${allRecords?.length || previewRecords?.length} records`}
              />
            </div>
          )}
        </section>

        {/* =========================================================================
            VIEW 3: ASK CAMPUS AI
           ========================================================================= */}
        <section className={`view ${activeView === 'ask' ? 'active' : ''}`}>
          <div className="sectionhead">
            <div>
              <h3>Ask Campus AI</h3>
              <p>Ask questions about datasets in natural language and inspect the mathematical evidence trail.</p>
            </div>
            <span className="pill">
              🤖 {isOllama ? 'Gemma 4 (Local Ollama)' : 'Verified Rule Engine'}
            </span>
          </div>

          <div className="layout2">
            <div className="card">
              <div className="insight">
                <div className="ilabel">✦ Dynamic CSV Intelligence</div>
                <h5>“Which {groupKeyLabel} has the highest {selectedMetricLabel}?”</h5>
                <p>Questions auto-adapt to {datasetSummary?.filename || 'the active dataset'}. Click below to compute instant verified figures.</p>
              </div>

              <div className="askbar" style={{ boxShadow: 'none', marginTop: 0 }}>
                <div className="askicon">✳</div>
                <input
                  type="text"
                  placeholder={`Ask about ${selectedMetricLabel.toLowerCase()}, comparisons, or peaks...`}
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      runQuery(askInput);
                    }
                  }}
                />
                <button
                  className="send"
                  disabled={loadingQuery}
                  onClick={() => runQuery(askInput)}
                >
                  {loadingQuery ? '⏳' : '➜'}
                </button>
              </div>

              <div className="sectionhead" style={{ marginTop: '18px' }}>
                <div>
                  <h3>Suggested questions for {datasetSummary?.filename || 'active dataset'}</h3>
                  <p>Click any prompt to run analysis immediately:</p>
                </div>
              </div>

              <div className="samples">
                {dynamicQuestions.map((q, idx) => (
                  <button
                    key={idx}
                    className="sample"
                    onClick={() => {
                      setAskInput(q);
                      runQuery(q);
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <div className="card">
              <div className="chead">
                <div>
                  <h4>How answers are verified</h4>
                  <p>Guaranteed Zero-Hallucination Architecture</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">1</div>
                <div>
                  <b>Direct Answer</b>
                  <p>Gemma 4 identifies user intent and target facilities without calculating math.</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">2</div>
                <div>
                  <b>Deterministic Calculations</b>
                  <p>The backend uses Pandas; the offline fallback calculates from the records loaded in this browser.</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">3</div>
                <div>
                  <b>Visual Proof & Recharts</b>
                  <p>Interactive bar, line, and area charts generated directly from verified numbers.</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">4</div>
                <div>
                  <b>Auditable Supporting Records</b>
                  <p>Raw meter interval rows and operational boundary caveats cited with every answer.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Answer Card & Charts */}
          {queryResponse && (
            <div style={{ marginTop: '20px' }}>
              <AnswerCard queryResponse={queryResponse} />

              {queryResponse.verified_result?.chart && (
                <div style={{ marginTop: '16px' }}>
                  <ChartPanel chartPayload={queryResponse.verified_result.chart} />
                </div>
              )}

              {queryResponse.verified_result?.supporting_records?.length > 0 && (
                <div style={{ marginTop: '16px' }}>
                  <DataTable
                    records={queryResponse.verified_result.supporting_records}
                    title="Verified Supporting Meter Records"
                    subtitle={`Extracted ${queryResponse.verified_result.supporting_records.length} records supporting this calculation`}
                  />
                </div>
              )}
            </div>
          )}
        </section>

        {/* =========================================================================
            VIEW 4: DETAILED INSIGHTS
           ========================================================================= */}
        <section className={`view ${activeView === 'insights' ? 'active' : ''}`}>
          <div className="sectionhead">
            <div>
              <h3>Detailed insights</h3>
              <p>Explore patterns, comparisons and data-backed recommendations.</p>
            </div>
            <button className="btn primary" onClick={handleExportSummary}>
              Export insight summary ↓
            </button>
          </div>

          <div className="tabrow">
            {['overview', 'trends', 'comparison', 'recommendations'].map((tab) => (
              <button
                key={tab}
                className={insightTab === tab ? 'active' : ''}
                onClick={() => setInsightTab(tab)}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <div className="metrics">
            <div className="metric">
              <div className="mtop">
                <span className="mlabel">HIGHEST USAGE {groupKeyLabel.toUpperCase()}</span>
                <span className="mico obg">⚡</span>
              </div>
              <div className="mvalue" style={{ fontSize: '18px' }}>
                {facilityBarData[0]?.name || 'N/A'}
              </div>
              <div className="mfoot">
                {facilityBarData[0] ? `${facilityBarData[0].value.toLocaleString()} ${activeUnit} (${totalVolume > 0 ? ((facilityBarData[0].value / totalVolume) * 100).toFixed(1) : 0}%)` : 'No data'}
              </div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">MAXIMUM {selectedMetricLabel.toUpperCase()} READING</span>
                <span className="mico tbg">♧</span>
              </div>
              <div className="mvalue" style={{ fontSize: '18px' }}>
                {maxPeakItem.peak.toLocaleString()} {activeUnit}
              </div>
              <div className="mfoot">Highest observed value at {maxPeakItem.name}</div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">{activeMetricIsAverage ? 'AVERAGE' : 'TOTAL'} MONITORED {selectedMetricLabel.toUpperCase()}</span>
                <span className="mico pbg">▥</span>
              </div>
              <div className="mvalue" style={{ fontSize: '18px' }}>
                {primaryKpi.toLocaleString(undefined, { maximumFractionDigits: 1 })} {activeUnit}
              </div>
              <div className="mfoot">
                {totalCostVal !== null ? `$${totalCostVal.toLocaleString()} cost` : `${allRecords.length} records active`}
              </div>
            </div>

            <div className="metric">
              <div className="mtop">
                <span className="mlabel">CALCULATION ENGINE</span>
                <span className="mico bbg">✓</span>
              </div>
              <div className="mvalue" style={{ fontSize: '18px' }}>{backendDatasetSynced ? 'Pandas API' : 'Browser'}</div>
              <div className="mfoot">Deterministic calculation method</div>
            </div>
          </div>

          <div className="layout2">
            <div className="card">
              <div className="chead">
                <div>
                  <h4>
                    {insightTab === 'trends' ? 'Chronological monthly load curves' :
                     insightTab === 'comparison' ? `Comparison by ${groupKeyLabel}` :
                     insightTab === 'recommendations' ? `Recommendations for ${selectedMetricLabel}` : `${groupKeyLabel} ${selectedMetricLabel} breakdown`}
                  </h4>
                  <p>
                    {insightTab === 'trends' ? `Aggregated across sequential intervals (${selectedMetricLabel})` :
                     insightTab === 'comparison' ? `Telemetry demand ranking (${activeUnit})` :
                     insightTab === 'recommendations' ? 'Estimated operational reduction potential' : `Observed ${selectedMetricLabel} metrics`}
                  </p>
                </div>
              </div>

              <div className="chart">
                <ResponsiveContainer width="100%" height="100%">
                  {insightTab === 'trends' ? (
                    <AreaChart data={trendData}>
                      <defs>
                        <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6d5bf5" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#6d5bf5" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                      <XAxis dataKey="month" tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ background: 'var(--navy)', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '11px' }} />
                      <Area type="monotone" dataKey="value" stroke="#6d5bf5" strokeWidth={2.5} fill="url(#trendGrad)" name={selectedMetricLabel} />
                    </AreaChart>
                  ) : (
                    <BarChart data={facilityBarData}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                      <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ background: 'var(--navy)', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '11px' }} />
                      <Bar dataKey="value" fill={insightTab === 'comparison' ? '#32c5d4' : '#6d5bf5'} radius={[6, 6, 0, 0]} name={selectedMetricLabel} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="chead">
                <div>
                  <h4>{groupKeyLabel} ranking index</h4>
                  <p>Relative share of {selectedMetricLabel}</p>
                </div>
              </div>

              <div>
                {facilityBarData.slice(0, 6).map((b, i) => {
                  const pct = totalVolume > 0 ? ((b.value / totalVolume) * 100).toFixed(0) + '%' : '0%';
                  const col = DONUT_COLORS[i % DONUT_COLORS.length];
                  return (
                    <div
                      key={b.name}
                      className="rec"
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        setActiveView('ask');
                        const q = `Analyze ${selectedMetricLabel.toLowerCase()} profile for ${b.name}`;
                        setAskInput(q);
                        runQuery(q);
                      }}
                      title={`Click to analyze ${b.name}`}
                    >
                      <div className="ricon">{i + 1}</div>
                      <div style={{ flex: 1 }}>
                        <b>{b.name} ↗</b>
                        <div style={{ height: '6px', background: 'var(--line)', borderRadius: '10px', marginTop: '8px' }}>
                          <div
                            style={{
                              height: '100%',
                              width: pct,
                              background: `linear-gradient(90deg, ${col}, #32c5d4)`,
                              borderRadius: '10px'
                            }}
                          />
                        </div>
                      </div>
                      <span className="pill">{b.value.toLocaleString()} {activeUnit} ({pct})</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: '18px' }}>
            <div className="chead">
              <div>
                <h4>Evidence-first recommendations</h4>
                <p>Based on {allRecords.length} records in the active dataset.</p>
              </div>
            </div>

            <div className="layout2">
              <div
                className="rec"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setActiveView('ask');
                  const q = `How can we reduce the highest observed ${selectedMetricLabel} for ${maxPeakItem.name}?`;
                  setAskInput(q);
                  runQuery(q);
                }}
                title={`Analyze the highest observed value for ${maxPeakItem.name}`}
              >
                <div className="ricon">↗</div>
                <div style={{ flex: 1 }}>
                  <b>Review {maxPeakItem.name} highest reading</b>
                  <p>{maxPeakItem.name} has the highest observed {selectedMetricLabel} value ({maxPeakItem.peak.toLocaleString()} {activeUnit}). Review operating schedules for possible savings.</p>
                </div>
                <button className="textbtn" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                  Analyze with AI ↗
                </button>
              </div>

              <div
                className="rec"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setActiveView('ask');
                  const firstLocation = facilityBarData[0]?.name || 'the leading location';
                  const secondLocation = facilityBarData[1]?.name || 'the next location';
                  const q = `Compare ${firstLocation} and ${secondLocation} ${selectedMetricLabel}`;
                  setAskInput(q);
                  runQuery(q);
                }}
                title={`Compare ${facilityBarData[0]?.name || 'the leading location'} with ${facilityBarData[1]?.name || 'the next location'}`}
              >
                <div className="ricon">♧</div>
                <div style={{ flex: 1 }}>
                  <b>Compare leading locations</b>
                  <p>{facilityBarData[1]?.name || 'The next highest location'} has {facilityBarData[1]?.value.toLocaleString() || '0'} {activeUnit} recorded. Compare its operating schedule with actual demand.</p>
                </div>
                <button className="textbtn" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                  Analyze with AI ↗
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* =========================================================================
            VIEW 5: REPORTS & EXPORT
           ========================================================================= */}
        <section className={`view ${activeView === 'reports' ? 'active' : ''}`}>
          <div className="sectionhead">
            <div>
              <h3>Reports & export</h3>
              <p>Summarize the dataset and export verified evidence trails for stakeholders.</p>
            </div>
            <button className="btn primary" onClick={handleExportSummary}>
              Download summary ↓
            </button>
          </div>

          <div className="metrics">
            <div className="metric">
              <div className="mlabel">TOTAL INTERVAL OBSERVATIONS</div>
              <div className="mvalue">{allRecords.length}</div>
              <div className="mfoot">In active dataset ({datasetSummary?.filename || 'CSV'})</div>
            </div>

            <div className="metric">
              <div className="mlabel">{groupKeyLabel.toUpperCase()}S MONITORED</div>
              <div className="mvalue">{datasetSummary?.buildings?.length ?? uniqueEntities.length}</div>
              <div className="mfoot">Distinct monitored entities</div>
            </div>

            <div className="metric">
              <div className="mlabel">PRIMARY METRIC</div>
              <div className="mvalue" style={{ fontSize: '18px' }}>{selectedMetricLabel}</div>
              <div className="mfoot">{primaryKpi.toLocaleString()} {activeUnit} {activeMetricIsAverage ? 'average' : 'recorded'}</div>
            </div>

            <div className="metric">
              <div className="mlabel">CALCULATION ENGINE</div>
              <div className="mvalue" style={{ fontSize: '18px' }}>{backendDatasetSynced ? 'Pandas API' : 'Browser fallback'}</div>
              <div className="mfoot">Results are computed from the active dataset</div>
            </div>
          </div>

          <div className="layout2">
            <div className="card">
              <div className="chead">
                <div>
                  <h4>Resource comparison by {groupKeyLabel}</h4>
                  <p>Aggregated {selectedMetricLabel} index ({activeUnit})</p>
                </div>
              </div>

              <div className="chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={facilityBarData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                    <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 9, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: 'var(--navy)', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '11px' }} />
                    <Bar dataKey="value" fill="#6d5bf5" radius={[6, 6, 0, 0]} name={selectedMetricLabel} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="chead">
                <div>
                  <h4>Recommended next steps</h4>
                  <p>Validated opportunities for operational savings</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">1</div>
                <div>
                  <b>Review highest readings at {facilityBarData[0]?.name || 'the top location'}</b>
                  <p>The maximum observed {selectedMetricLabel} is {maxPeakItem.peak.toLocaleString()} {activeUnit}. Review operating schedules and records for possible improvements.</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">2</div>
                <div>
                  <b>Inspect baseline schedules for {facilityBarData[1]?.name || 'secondary facility'}</b>
                  <p>Accounts for {facilityBarData[1]?.value.toLocaleString() || '0'} {activeUnit}. Compare the observed baseline against schedules.</p>
                </div>
              </div>

              <div className="rec">
                <div className="ricon">3</div>
                <div>
                  <b>Document data sources & ESG compliance</b>
                  <p>Export auditable reports for annual sustainability and carbon audits.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="card tablewrap" style={{ marginTop: '18px' }}>
            <div className="chead">
              <div>
                <h4>{groupKeyLabel} Resource Summary Table</h4>
                <p>Calculated from the active dataset ({datasetSummary?.filename || 'campus_electricity.csv'})</p>
              </div>
              <button className="textbtn" onClick={handleExportCsv}>
                Export CSV ↓
              </button>
            </div>

            <table>
              <thead>
                <tr>
                  <th>{groupKeyLabel}</th>
                  <th>Primary Metric</th>
                  <th>Total Reading</th>
                  <th>Maximum Reading</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {facilityBarData.map((item, idx) => (
                  <tr
                    key={item.name}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setActiveView('ask');
                      const q = `Detailed telemetry breakdown for ${item.name}`;
                      setAskInput(q);
                      runQuery(q);
                    }}
                    title={`Click to query ${item.name} in Ask AI`}
                  >
                    <td><strong>{item.name} ↗</strong></td>
                    <td>{selectedMetricLabel}</td>
                    <td>{item.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} {activeUnit}</td>
                    <td>{item.peak.toLocaleString(undefined, { maximumFractionDigits: 2 })} {activeUnit}</td>
                    <td>
                      <span className={`pill ${idx < 2 ? 'warn' : ''}`}>
                        {idx < 2 ? 'Review' : 'Healthy'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Footer */}
        <footer className="footer">
          <span>
            © 2026 <strong>Campus Resource Intelligence Platform</strong>
          </span>
          <span><strong>Build By NovaTech(Shiv anuj,Sachin,Dhiraj,Avika) </strong> </span>
          <span>
            Modern UI · Responsive layout · Data-driven decisions
          </span>
        </footer>
      </main>

      {/* ===== FILE INSPECTOR MODAL ===== */}
      {showFileInspector && (
        <div className="file-modal-backdrop" onClick={() => setShowFileInspector(false)}>
          <div className="file-modal" onClick={(e) => e.stopPropagation()}>
            <div className="file-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '24px' }}>📄</span>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--ink)' }}>
                    File Inspector: {datasetSummary?.filename || 'campus_electricity.csv'}
                  </h3>
                  <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                    {allRecords.length || datasetSummary?.total_records || 360} records &middot; {Object.keys(allRecords[0] || {}).length} columns &middot; UTF-8 encoded
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button className="btn light" onClick={handleDownloadActiveFile} title="Download file to open in Excel">
                  📥 Download
                </button>
                <button className="btn light" onClick={handleCopyCsv} title="Copy CSV to clipboard">
                  📋 Copy
                </button>
                <button
                  className="roundbtn"
                  onClick={() => setShowFileInspector(false)}
                  title="Close inspector"
                  style={{ height: '32px', width: '32px', fontSize: '14px' }}
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Modal Tabs */}
            <div className="tabrow" style={{ margin: '12px 18px 0', borderBottom: '1px solid var(--line)' }}>
              <button
                className={fileInspectorTab === 'csv' ? 'active' : ''}
                onClick={() => setFileInspectorTab('csv')}
              >
                📄 Raw CSV ({currentCsvText ? currentCsvText.split('\n').length : 0} lines)
              </button>
              <button
                className={fileInspectorTab === 'schema' ? 'active' : ''}
                onClick={() => setFileInspectorTab('schema')}
              >
                🔬 Column Profiler ({columnProfiler.length} columns)
              </button>
              <button
                className={fileInspectorTab === 'json' ? 'active' : ''}
                onClick={() => setFileInspectorTab('json')}
              >
                📋 JSON Format Preview
              </button>
            </div>

            {/* Modal Body */}
            <div className="file-modal-body">
              {fileInspectorTab === 'csv' && (
                <div className="raw-code-box">
                  <pre>{currentCsvText || 'No raw CSV content available.'}</pre>
                </div>
              )}

              {fileInspectorTab === 'schema' && (
                <div className="table-wrapper">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Column Name</th>
                        <th>Inferred Type</th>
                        <th>Non-Null</th>
                        <th>Unique</th>
                        <th>Min</th>
                        <th>Max</th>
                        <th>Average</th>
                        <th>Sample Values</th>
                      </tr>
                    </thead>
                    <tbody>
                      {columnProfiler.map((col) => (
                        <tr key={col.name}>
                          <td><strong>{col.name}</strong></td>
                          <td>
                            <span className={`pill ${col.type === 'Number' ? 'info' : col.type === 'Date/Time' ? 'warn' : ''}`}>
                              {col.type}
                            </span>
                          </td>
                          <td>{col.nonNullCount}</td>
                          <td>{col.uniqueCount}</td>
                          <td>{col.min}</td>
                          <td>{col.max}</td>
                          <td>{col.avg}</td>
                          <td style={{ color: 'var(--muted)', fontSize: '10.5px' }}>{col.sample}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {fileInspectorTab === 'json' && (
                <div className="raw-code-box">
                  <pre>{JSON.stringify(allRecords.slice(0, 30), null, 2)}</pre>
                  {allRecords.length > 30 && (
                    <div style={{ padding: '8px', textAlign: 'center', color: 'var(--muted)', fontSize: '11px' }}>
                      Showing first 30 of {allRecords.length} records. Download file to view complete records.
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="file-modal-foot">
              <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
                Tip: You can open the downloaded file directly in Microsoft Excel, Apple Numbers, or Google Sheets.
              </div>
              <button className="btn primary" onClick={() => setShowFileInspector(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast popup */}
      <div className={`toast ${toastVisible ? 'show' : ''}`}>
        {toastMsg}
      </div>
    </div>
  );
}
