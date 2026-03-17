import React, { useState, useMemo, useEffect } from 'react';
import { 
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, AreaChart, Area, Legend, ReferenceLine, 
  ComposedChart, Scatter 
} from 'recharts';
import Plot from 'react-plotly.js';
import type { PlotSelectionEvent } from 'plotly.js';

// --- TYPES ---
interface DashboardProps {
  data: any[];       
  fullData: any[];   
  columns: string[];
  onBack: () => void;
}

interface DecompositionResult {
  observed: number[];
  trend: number[];
  seasonal: number[];
  residual: number[];
}

interface PredictionMetrics {
  mape: number;
  rmse: number;
  mae: number;
}

// --- ICONS ---
const Icons = {
  Overview: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" /></svg>),
  ViewData: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>),
  Decomposition: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 12c2-4 4-5 6-2s4 5 6 2 4-2 4-2" /></svg>),
  TimeOf: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>),
  Scatter: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>),
  Prediction: () => (<svg className="w-5 h-5 text-gray-400 group-hover:text-white transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>),
  ChevronLeft: () => (<svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>),
  ChevronRight: () => (<svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>)
};

// --- HELPER COMPONENTS ---
const HelpIcon: React.FC<{ text: string }> = ({ text }) => (
  <div className="group relative inline-block ml-2 cursor-help">
    <div className="bg-gray-200 text-gray-600 rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold hover:bg-blue-100 hover:text-blue-600 transition-colors">?</div>
    <div className="invisible group-hover:visible absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 w-64 p-2 bg-slate-800 text-white text-xs rounded shadow-lg z-50 text-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
      {text}
      <div className="absolute top-full left-1/2 transform -translate-x-1/2 border-4 border-transparent border-t-slate-800"></div>
    </div>
  </div>
);

const calculateCorrelation = (data: any[], key1: string, key2: string) => {
  const n = data.length;
  if (n < 2) return 0;
  let sum1 = 0, sum2 = 0, sum1Sq = 0, sum2Sq = 0, pSum = 0;
  for (let i = 0; i < n; i++) {
    const val1 = data[i][key1] || 0;
    const val2 = data[i][key2] || 0;
    sum1 += val1;
    sum2 += val2;
    sum1Sq += val1 * val1;
    sum2Sq += val2 * val2;
    pSum += val1 * val2;
  }
  const num = pSum - (sum1 * sum2 / n);
  const den = Math.sqrt((sum1Sq - Math.pow(sum1, 2) / n) * (sum2Sq - Math.pow(sum2, 2) / n));
  return den === 0 ? 0 : num / den;
};

// --- MAIN COMPONENT ---
export const Dashboard: React.FC<DashboardProps> = ({ data, fullData, columns, onBack }) => {
  const [activeView, setActiveView] = useState<'overview' | 'viewData' | 'decomposition' | 'timeOf' | 'scatter' | 'prediction'>('overview');
  const [isLoading, setIsLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [localFullData, setLocalFullData] = useState<any[]>(fullData);
  const [localColumns, setLocalColumns] = useState<string[]>(columns);

  useEffect(() => {
    setLocalFullData(fullData);
    setLocalColumns(columns);
  }, [fullData, columns]);

  // -- Scatter State --
  const [xVar, setXVar] = useState<string>('');
  const [yVar, setYVar] = useState<string>('');
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);

  // -- Prediction State --
  const [predTarget, setPredTarget] = useState<string>('');
  const [predFeatures, setPredFeatures] = useState<string[]>([]);
  const [predDateCol, setPredDateCol] = useState<string>('');
  const [predHorizon, setPredHorizon] = useState<number>(12);
  const [predModel, setPredModel] = useState<string>('lightgbm'); 
  const [predResult, setPredResult] = useState<{ metrics: PredictionMetrics; validationData: any[]; futureData: any[]; } | null>(null);

  // -- DECOMPOSITION STATE --
  const [decompTarget, setDecompTarget] = useState<string>('');
  const [decompMethod, setDecompMethod] = useState<'savgol' | 'ma'>('savgol');
  const [outlierMethod, setOutlierMethod] = useState<'none' | 'zscore' | 'iqr' | 'mad'>('none');
  const [savgolWindow, setSavgolWindow] = useState<number>(15);
  const [savgolPoly, setSavgolPoly] = useState<number>(3);
  const [maOffset, setMaOffset] = useState<number>(0);
  const [maSize, setMaSize] = useState<number>(10);
  const [decompResult, setDecompResult] = useState<any[]>([]);

  // -- TIME OF? STATE --
  const [timeOfMetric, setTimeOfMetric] = useState<'max' | 'min' | 'variability'>('max');
  const [timeOfWindowPct, setTimeOfWindowPct] = useState<number>(10);
  const [timeOfTimeCol, setTimeOfTimeCol] = useState<string>('');

  const numericColumns = useMemo(() => {
    if (localFullData.length === 0) return [];
    return Object.keys(localFullData[0]).filter(k => typeof localFullData[0][k] === 'number');
  }, [localFullData]);

  // FIXED: More robust axisKey detection that falls back to the literal first column
  const axisKey = useMemo(() => {
    if (localColumns.length === 0) return '';
    return localColumns.find(c => ['date', 'time', 'year', 'month', 'dt', 'timestamp'].includes(c.toLowerCase())) || localColumns[0];
  }, [localColumns]);

  useEffect(() => {
    if (numericColumns.length > 0) {
      if (!xVar) setXVar(numericColumns[0]);
      if (!yVar) setYVar(numericColumns[1]);
      if (!predTarget) setPredTarget(numericColumns[0]);
      if (!decompTarget) setDecompTarget(numericColumns[0]);
    }
  }, [numericColumns]);

  // FIXED: Ensure timeOfTimeCol initializes correctly and resets if invalid
  useEffect(() => {
    if (!timeOfTimeCol && axisKey) {
        setTimeOfTimeCol(axisKey);
    } else if (localColumns.length > 0 && !localColumns.includes(timeOfTimeCol)) {
        setTimeOfTimeCol(axisKey);
    }
  }, [axisKey, timeOfTimeCol, localColumns]);

  // --- TIME OF? COMPUTATION ---
  const timeOfResults = useMemo(() => {
    if (!localFullData || localFullData.length === 0 || !timeOfTimeCol) return [];
    
    // Safety check: ensure the column actually exists in the data
    if (!(timeOfTimeCol in localFullData[0])) return [];

    const n = localFullData.length;
    const windowSize = Math.max(1, Math.floor(n * (timeOfWindowPct / 100)));

    return numericColumns.filter(c => c !== timeOfTimeCol).map(col => {
      let eventTime: any = null;
      let eventVal: number | null = null;

      if (timeOfMetric === 'max') {
        let maxVal = -Infinity;
        let maxIdx = 0;
        for (let i = 0; i < n; i++) {
          const v = localFullData[i][col];
          if (v != null && v > maxVal) { maxVal = v; maxIdx = i; }
        }
        eventTime = localFullData[maxIdx]?.[timeOfTimeCol];
        eventVal = maxVal !== -Infinity ? maxVal : null;
      } 
      else if (timeOfMetric === 'min') {
        let minVal = Infinity;
        let minIdx = 0;
        for (let i = 0; i < n; i++) {
          const v = localFullData[i][col];
          if (v != null && v < minVal) { minVal = v; minIdx = i; }
        }
        eventTime = localFullData[minIdx]?.[timeOfTimeCol];
        eventVal = minVal !== Infinity ? minVal : null;
      } 
      else if (timeOfMetric === 'variability') {
        let sum = 0, sumSq = 0, validCount = 0;

        for (let j = 0; j < windowSize && j < n; j++) {
          const v = localFullData[j][col];
          if (v != null) { sum += v; sumSq += v * v; validCount++; }
        }

        let maxVar = -1;
        let maxVarIdx = 0;
        const calcVar = () => validCount > 1 ? (sumSq / validCount) - ((sum / validCount) * (sum / validCount)) : -1;
        
        maxVar = calcVar();
        maxVarIdx = 0;

        for (let i = 1; i <= n - windowSize; i++) {
          const outVal = localFullData[i - 1][col];
          if (outVal != null) { sum -= outVal; sumSq -= outVal * outVal; validCount--; }

          const inVal = localFullData[i + windowSize - 1][col];
          if (inVal != null) { sum += inVal; sumSq += inVal * inVal; validCount++; }

          const currentVar = calcVar();
          if (currentVar > maxVar) { maxVar = currentVar; maxVarIdx = i; }
        }
        
        // Grab the start of the window
        eventTime = localFullData[maxVarIdx]?.[timeOfTimeCol];
        eventVal = maxVar !== -1 ? maxVar : null;
      }
      return { column: col, eventTime, eventValue: eventVal };
    });
  }, [localFullData, numericColumns, timeOfTimeCol, timeOfMetric, timeOfWindowPct]);

  // --- DOWNLOAD CSV HANDLER ---
  const handleDownloadCSV = () => {
    if (!localFullData.length) return;
    const headers = Object.keys(localFullData[0]);
    const csvRows = [];
    csvRows.push(headers.join(',')); 
    for (const row of localFullData) {
      const values = headers.map(header => {
        const val = row[header];
        const escaped = ('' + (val ?? '')).replace(/"/g, '""');
        return `"${escaped}"`;
      });
      csvRows.push(values.join(','));
    }
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dashboard_data_export.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // --- DECOMPOSITION EFFECT ---
  useEffect(() => {
    if (activeView === 'decomposition' && decompTarget) {
      const fetchDecomp = async () => {
        try {
          const response = await fetch('/api/decomposition/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                data: localFullData, column: decompTarget, method: decompMethod, outlierMethod: outlierMethod,
                savgolWindow, savgolPoly, maOffset, maSize 
            })
          });
          const json = await response.json();
          if (json.status === 'success') { setDecompResult(json.data); }
        } catch (e) { console.error("Decomp error", e); }
      };
      fetchDecomp();
    }
  }, [activeView, decompTarget, decompMethod, outlierMethod, savgolWindow, savgolPoly, maOffset, maSize, localFullData]);

  const handleDecompExport = async () => {
    setIsLoading(true);
    try {
      const response = await fetch('/api/decomposition/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
            data: localFullData, column: decompTarget, method: decompMethod, savgolWindow, savgolPoly, maOffset, maSize 
        })
      });
      const json = await response.json();
      if (json.status === 'success') {
        setLocalFullData(json.data);
        setLocalColumns(json.columns);
        alert(`Success! Added columns:\n\n${json.columns.slice(-2).join('\n')}`);
      } else { alert("Export failed: " + json.error); }
    } catch (e) { console.error(e); alert("Error exporting data"); } finally { setIsLoading(false); }
  };

  const filteredData = useMemo(() => {
    if (selectedIndices.length === 0) return localFullData;
    const indexSet = new Set(selectedIndices);
    return localFullData.filter((_, i) => indexSet.has(i));
  }, [localFullData, selectedIndices]);

  const outlierData = useMemo(() => {
    if (!decompResult.length) return [];
    const outlierIndices = new Set(decompResult.filter(d => d.is_outlier).map(d => d.index));
    return localFullData.filter((_, i) => outlierIndices.has(i));
  }, [decompResult, localFullData]);

  const graphDataWithOutliers = useMemo(() => {
      return decompResult.map(d => ({ ...d, OutlierVal: d.is_outlier ? d.Original : null }));
  }, [decompResult]);

  const correlationMatrix = useMemo(() => {
    if (filteredData.length < 2) return [];
    return numericColumns.map(rowVar => {
      const row: any = { name: rowVar };
      numericColumns.forEach(colVar => {
        row[colVar] = parseFloat(calculateCorrelation(filteredData, rowVar, colVar).toFixed(2));
      });
      return row;
    });
  }, [filteredData, numericColumns]);

  const handlePredict = async () => {
    setIsLoading(true);
    try {
      const response = await fetch('/api/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: localFullData, targetColumn: predTarget, featureColumns: predFeatures, dateColumn: predDateCol, horizon: predHorizon, model: predModel })
      });
      const json = await response.json();
      if (json.status === 'success') { setPredResult({ metrics: json.metrics, validationData: json.validation_data, futureData: json.future_data }); } 
      else { alert("Prediction failed: " + json.error); }
    } catch (e) { console.error(e); alert("Error connecting to prediction engine"); } finally { setIsLoading(false); }
  };

  const handleClearPrediction = () => { setPredResult(null); setPredFeatures([]); };
  const handleSelection = (event: Readonly<PlotSelectionEvent>) => {
    if (!event || !event.points || event.points.length === 0) { setSelectedIndices([]); return; }
    const indices = event.points.map(p => p.pointIndex ?? p.pointNumber);
    setSelectedIndices(indices);
  };

  const menuItems = [
    { id: 'overview', label: 'Overview', Icon: Icons.Overview },
    { id: 'viewData', label: 'View Data', Icon: Icons.ViewData },
    { id: 'decomposition', label: 'Decomposition', Icon: Icons.Decomposition },
    { id: 'timeOf', label: 'Time of?', Icon: Icons.TimeOf },
    { id: 'scatter', label: 'Analysis', Icon: Icons.Scatter }, 
    { id: 'prediction', label: 'Prediction', Icon: Icons.Prediction },
  ];

  return (
    <div className="flex h-screen bg-gray-100 font-sans overflow-hidden">
      
      <aside className={`bg-slate-900 text-white flex flex-col shadow-xl z-20 transition-all duration-300 absolute md:relative h-full ${sidebarOpen ? 'w-64 translate-x-0' : 'w-0 -translate-x-full md:w-0 md:translate-x-0 overflow-hidden'}`}>
        <div className="p-6 text-xl font-bold border-b border-slate-700 bg-slate-800 flex justify-between items-center whitespace-nowrap shrink-0"><span>Analytics Hub</span></div>
        <nav className="flex-1 p-4 overflow-y-auto whitespace-nowrap flex flex-col gap-2">
          {menuItems.map(({ id, label, Icon }) => (
            <button key={id} onClick={() => setActiveView(id as any)} className={`group w-full flex items-center gap-3 text-left px-4 py-3 rounded transition-all shrink-0 ${activeView === id ? 'bg-blue-600 shadow-lg text-white' : 'hover:bg-slate-800 text-gray-300'}`}>
              <Icon /><span className="font-medium">{label}</span>
            </button>
          ))}
        </nav>
        <div className="p-4 border-t border-slate-700 shrink-0">
          <button onClick={onBack} className="w-full flex items-center justify-center gap-2 px-4 py-3 text-red-300 hover:bg-slate-800 hover:text-red-200 rounded transition-colors whitespace-nowrap"><span>←</span> Return to Start</button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col h-full overflow-hidden relative">
        
        <div className="bg-white border-b p-4 flex items-center shadow-sm z-10 shrink-0">
          <button onClick={() => setSidebarOpen(!sidebarOpen)} className="p-2 hover:bg-gray-100 rounded text-gray-600 mr-4 transition-colors">
            {sidebarOpen ? <Icons.ChevronLeft /> : <Icons.ChevronRight />}
          </button>
          <h2 className="text-xl font-semibold text-gray-700 capitalize">{activeView === 'scatter' ? 'Analysis' : activeView === 'timeOf' ? 'Time of?' : activeView.replace(/([A-Z])/g, ' $1').trim()} Dashboard</h2>
        </div>

        <div className="flex-1 p-8 overflow-y-auto scroll-smooth relative">
          {isLoading && <div className="absolute top-4 right-8 bg-blue-600 text-white px-4 py-2 rounded-full shadow-lg animate-pulse z-50 font-bold text-sm">⚙️ Processing...</div>}

          {/* VIEW 1: OVERVIEW */}
          {activeView === 'overview' && (
            <div className="animate-fade-in grid grid-cols-1 gap-8">
              {numericColumns.map((col) => (
                <div key={col} className="bg-white p-6 rounded-lg shadow border border-gray-200">
                  <h3 className="text-lg font-bold text-gray-700 mb-4">{col}</h3>
                  <div className="h-72"><ResponsiveContainer><LineChart data={data}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey={axisKey}/><YAxis/><Tooltip/><Line type="monotone" dataKey={col} stroke="#3b82f6" strokeWidth={2} dot={false}/></LineChart></ResponsiveContainer></div>
                </div>
              ))}
            </div>
          )}

          {/* VIEW 2: VIEW DATA */}
          {activeView === 'viewData' && (
            <div className="animate-fade-in bg-white rounded-lg shadow border border-gray-200 flex flex-col h-[calc(100vh-140px)]">
              <div className="p-4 border-b bg-gray-50 flex justify-between items-center">
                 <div className="flex items-center gap-4">
                    <h3 className="font-bold text-gray-700">Dataset Preview ({localFullData.length} Rows)</h3>
                    <button onClick={handleDownloadCSV} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold py-1 px-3 rounded shadow transition-colors flex items-center gap-2">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                      Download CSV
                    </button>
                 </div>
                 <span className="text-xs text-gray-400 italic">Showing all available data points</span>
              </div>
              <div className="flex-1 overflow-auto">
                <table className="min-w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-100 sticky top-0 z-10 shadow-sm">
                    <tr>
                      <th className="px-6 py-3 font-bold text-gray-600 border-b">#</th>
                      {localColumns.map(col => <th key={col} className="px-6 py-3 font-bold text-gray-600 border-b">{col}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {localFullData.map((row, idx) => (
                      <tr key={idx} className="hover:bg-blue-50 transition-colors">
                        <td className="px-6 py-3 text-gray-400 font-mono text-xs border-r">{idx + 1}</td>
                        {localColumns.map(col => (
                          <td key={`${idx}-${col}`} className="px-6 py-3 text-gray-700">
                            {row[col] !== null && row[col] !== undefined ? row[col].toString() : <span className="text-red-300 italic">null</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VIEW 3: DECOMPOSITION */}
          {activeView === 'decomposition' && (
             <div className="animate-fade-in space-y-6">
                <div className="bg-white p-6 rounded-lg shadow border border-gray-200">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="text-xl font-bold text-gray-700">Decomposition & Outliers</h3>
                        <button onClick={handleDecompExport} className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-4 rounded shadow flex items-center gap-2 transition-transform active:scale-95">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                            Live Export
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-end mb-6">
                        <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Target Variable</label><select className="w-full border p-2 rounded bg-white" value={decompTarget} onChange={e => setDecompTarget(e.target.value)}>{numericColumns.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                        <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Decomposition Method</label><select className="w-full border p-2 rounded bg-white" value={decompMethod} onChange={e => setDecompMethod(e.target.value as 'savgol' | 'ma')}><option value="savgol">Savitzky-Golay Smoothing</option><option value="ma">Moving Average</option></select></div>
                        <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Outlier Technique</label><select className="w-full border p-2 rounded bg-white" value={outlierMethod} onChange={e => setOutlierMethod(e.target.value as any)}><option value="none">None</option><option value="zscore">Z-Score {'>'} 3σ</option><option value="iqr">Interquartile Range (IQR)</option><option value="mad">Median Absolute Deviation (MAD)</option></select></div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-end mb-6">
                        {decompMethod === 'savgol' ? (
                            <><div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Window Length: {savgolWindow}</label><input type="range" min="5" max="40" step="2" value={savgolWindow} onChange={e => setSavgolWindow(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" /><div className="flex justify-between text-xs text-gray-400 mt-1"><span>5</span><span>40</span></div></div><div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Poly Order: {savgolPoly}</label><input type="range" min="2" max="10" step="1" value={savgolPoly} onChange={e => setSavgolPoly(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" /><div className="flex justify-between text-xs text-gray-400 mt-1"><span>2</span><span>10</span></div></div></>
                        ) : (
                            <><div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Window Offset: {maOffset}</label><input type="range" min="-30" max="30" step="1" value={maOffset} onChange={e => setMaOffset(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" /><div className="flex justify-between text-xs text-gray-400 mt-1"><span>-30 (Backward)</span><span>0 (Centered)</span><span>+30 (Forward)</span></div></div><div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Window Size: {maSize}</label><input type="range" min="0" max="60" step="1" value={maSize} onChange={e => setMaSize(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" /><div className="flex justify-between text-xs text-gray-400 mt-1"><span>0</span><span>60</span></div></div></>
                        )}
                    </div>

                    <div className="mb-8"><h4 className="font-bold text-gray-600 mb-2">Signal Smoothing</h4><div className="h-72 border rounded bg-gray-50 p-2"><ResponsiveContainer><ComposedChart data={graphDataWithOutliers}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="index" /><YAxis /><Tooltip /><Legend /><Line type="monotone" dataKey="Original" stroke="#cbd5e1" strokeWidth={2} dot={false} /><Line type="monotone" dataKey="Smoothed" stroke="#2563eb" strokeWidth={2} dot={false} /><Scatter dataKey="OutlierVal" name="Outliers" fill="#ef4444" /></ComposedChart></ResponsiveContainer></div></div>
                    <div className="mb-8"><h4 className="font-bold text-gray-600 mb-2">Residuals (Noise)</h4><div className="h-48 border rounded bg-gray-50 p-2"><ResponsiveContainer><AreaChart data={decompResult}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="index" /><YAxis /><Tooltip /><Area type="monotone" dataKey="Residual" stroke="#64748b" fill="#f1f5f9" /></AreaChart></ResponsiveContainer></div></div>

                    {outlierMethod !== 'none' && (
                        <div>
                            <div className="flex justify-between items-center mb-2"><h4 className="font-bold text-gray-600">Identified Outliers ({outlierData.length})</h4></div>
                            <div className="border rounded bg-white max-h-64 overflow-auto shadow-inner">
                                <table className="min-w-full text-left text-sm whitespace-nowrap">
                                  <thead className="bg-gray-100 sticky top-0 z-10 shadow-sm"><tr><th className="px-4 py-2 font-bold text-gray-600 border-b">Index</th>{localColumns.map(col => <th key={col} className="px-4 py-2 font-bold text-gray-600 border-b">{col}</th>)}</tr></thead>
                                  <tbody className="divide-y divide-gray-100">
                                    {outlierData.length > 0 ? (
                                        outlierData.map((row, idx) => {
                                            const originalIndex = localFullData.indexOf(row);
                                            return ( <tr key={idx} className="hover:bg-red-50 transition-colors"><td className="px-4 py-2 text-red-500 font-bold border-r">{originalIndex + 1}</td>{localColumns.map(col => ( <td key={`${idx}-${col}`} className="px-4 py-2 text-gray-700">{row[col] !== null && row[col] !== undefined ? row[col].toString() : <span className="text-red-300 italic">null</span>}</td> ))}</tr> )
                                        })
                                    ) : ( <tr><td colSpan={localColumns.length + 1} className="p-4 text-center text-gray-400 italic">No outliers detected with the current settings.</td></tr> )}
                                  </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>
             </div>
          )}

          {/* VIEW 4: TIME OF? */}
          {activeView === 'timeOf' && (
            <div className="animate-fade-in space-y-6">
                <div className="bg-white p-6 rounded-lg shadow border border-gray-200">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="text-xl font-bold text-gray-700">Time of Event Analysis</h3>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-end mb-6">
                        <div>
                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Time Variable</label>
                            <select className="w-full border p-2 rounded bg-white" value={timeOfTimeCol} onChange={e => setTimeOfTimeCol(e.target.value)}>
                                {localColumns.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Event Metric</label>
                            <select className="w-full border p-2 rounded bg-white" value={timeOfMetric} onChange={e => setTimeOfMetric(e.target.value as any)}>
                                <option value="max">Time of Maximum</option>
                                <option value="min">Time of Minimum</option>
                                <option value="variability">Time of Max Variability</option>
                            </select>
                        </div>
                        {timeOfMetric === 'variability' && (
                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Window Size: {timeOfWindowPct}%</label>
                                <input type="range" min="5" max="50" step="1" value={timeOfWindowPct} onChange={e => setTimeOfWindowPct(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" />
                                <div className="flex justify-between text-xs text-gray-400 mt-1"><span>5%</span><span>50%</span></div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 h-[400px]">
                    <div className="bg-white p-4 rounded-lg shadow border border-gray-200 flex flex-col">
                        <h4 className="font-bold text-gray-600 mb-2">Distribution of Times</h4>
                        <div className="flex-1 relative">
                            <Plot 
                                data={[{ x: timeOfResults.map(d => d.eventTime), type: 'box', boxpoints: 'all', jitter: 0.3, pointpos: -1.8, name: 'Event Time', marker: { color: '#2563eb' } }]} 
                                layout={{ margin: { t: 10, r: 10, l: 60, b: 40 }, autosize: true, uirevision: 'true' }} 
                                style={{ width: '100%', height: '100%' }} 
                                useResizeHandler={true} 
                            />
                        </div>
                    </div>
                    <div className="bg-white p-4 rounded-lg shadow border border-gray-200 flex flex-col">
                        <h4 className="font-bold text-gray-600 mb-2">Histogram of Times</h4>
                        <div className="flex-1 relative">
                            <Plot 
                                data={[{ x: timeOfResults.map(d => d.eventTime), type: 'histogram', marker: { color: '#8b5cf6' } }]} 
                                layout={{ margin: { t: 10, r: 10, l: 40, b: 40 }, autosize: true, uirevision: 'true' }} 
                                style={{ width: '100%', height: '100%' }} 
                                useResizeHandler={true} 
                            />
                        </div>
                    </div>
                </div>

                <div className="bg-white rounded-lg shadow border border-gray-200 flex flex-col max-h-[400px]">
                    <div className="p-4 border-b bg-gray-50 flex justify-between items-center">
                        <h3 className="font-bold text-gray-700">Event Details by Time Series</h3>
                    </div>
                    <div className="flex-1 overflow-auto">
                        <table className="min-w-full text-left text-sm whitespace-nowrap">
                            <thead className="bg-gray-100 sticky top-0 z-10 shadow-sm">
                                <tr>
                                    <th className="px-6 py-3 font-bold text-gray-600 border-b">Time Series (Column)</th>
                                    <th className="px-6 py-3 font-bold text-gray-600 border-b">Event Time</th>
                                    <th className="px-6 py-3 font-bold text-gray-600 border-b">{timeOfMetric === 'variability' ? 'Max Variance' : 'Value at Event'}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {timeOfResults.map((row, idx) => (
                                    <tr key={idx} className="hover:bg-blue-50 transition-colors">
                                        <td className="px-6 py-3 text-gray-700 font-bold">{row.column}</td>
                                        <td className="px-6 py-3 text-gray-700">{row.eventTime != null ? row.eventTime.toString() : 'N/A'}</td>
                                        <td className="px-6 py-3 text-gray-700">{row.eventValue != null ? row.eventValue.toFixed(4) : 'N/A'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
          )}

          {/* VIEW 5: SCATTER (RENAMED ANALYSIS) */}
          {activeView === 'scatter' && (
            <div className="animate-fade-in flex flex-col gap-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 h-[500px]">
                <div className="bg-white p-4 rounded-lg shadow border border-gray-200 flex flex-col">
                   <div className="flex gap-4 mb-4 z-10">
                      <div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">X Axis</label><select className="w-full border p-2 rounded" value={xVar} onChange={e => setXVar(e.target.value)}>{numericColumns.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                      <div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Y Axis</label><select className="w-full border p-2 rounded" value={yVar} onChange={e => setYVar(e.target.value)}>{numericColumns.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                   </div>
                   <div className="flex-1 relative">
                      <Plot data={[{ x: localFullData.map(d => d[xVar]), y: localFullData.map(d => d[yVar]), type: 'scatter', mode: 'markers', marker: { color: '#2563eb', opacity: 0.5, size: 8 }, selectedpoints: selectedIndices.length > 0 ? selectedIndices : null, selected: { marker: { color: '#dc2626', opacity: 1, size: 10 } }, unselected: { marker: { color: '#2563eb', opacity: 0.1, size: 6 } } }]} layout={{ margin: { t: 10, r: 10, l: 40, b: 40 }, dragmode: 'lasso', autosize: true, hovermode: 'closest', uirevision: 'true' }} style={{ width: '100%', height: '100%' }} useResizeHandler={true} onSelected={handleSelection} onDeselect={() => setSelectedIndices([])} />
                   </div>
                </div>
                <div className="bg-white p-4 rounded-lg shadow border border-gray-200 overflow-auto">
                    <h3 className="font-bold text-gray-700 mb-4">Correlation Matrix</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead><tr><th className="p-1"></th>{numericColumns.map(c => <th key={c} title={c} className="p-1 truncate max-w-[50px] cursor-help hover:bg-gray-100 transition-colors">{c}</th>)}</tr></thead>
                        <tbody>{correlationMatrix.map(row => ( <tr key={row.name}> <td title={row.name} className="font-bold p-1 truncate max-w-[80px] cursor-help hover:bg-gray-100 transition-colors">{row.name}</td> {numericColumns.map(col => { const val = row[col]; const bg = val > 0 ? `rgba(59, 130, 246, ${Math.abs(val)})` : `rgba(239, 68, 68, ${Math.abs(val)})`; return ( <td key={col} title={`${row.name} vs ${col}: ${val}`} style={{ backgroundColor: bg }} className="p-2 text-center border border-white">{val}</td> ) })} </tr> ))}</tbody>
                      </table>
                    </div>
                </div>
              </div>
              <div className="bg-white p-6 rounded-lg shadow border border-gray-200"><h3 className="font-bold text-gray-700 mb-4">Distributions</h3><div className="grid grid-cols-2 md:grid-cols-4 gap-4">{numericColumns.map(col => (<div key={col} className="h-32 border rounded p-2"><p className="text-xs font-bold text-center mb-1 truncate">{col}</p><Plot data={[{ x: filteredData.map(d => d[col]), type: 'histogram', marker: { color: '#8884d8' }, }]} layout={{ margin: { t: 0, r: 0, l: 0, b: 20 }, xaxis: { showticklabels: false }, yaxis: { showticklabels: false, showgrid: false }, bargap: 0.1, uirevision: 'true' }} style={{ width: '100%', height: '100%' }} useResizeHandler={true} config={{ displayModeBar: false }} /></div>))}</div></div>
            </div>
          )}

          {/* VIEW 6: PREDICTION */}
          {activeView === 'prediction' && (
            <div className="animate-fade-in space-y-6">
              <div className="bg-white p-6 rounded-lg shadow border border-gray-200">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-6">
                  <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Target</label><select className="w-full border p-2 rounded" value={predTarget} onChange={e => setPredTarget(e.target.value)}>{numericColumns.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                  <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Date Col</label><select className="w-full border p-2 rounded" value={predDateCol} onChange={e => setPredDateCol(e.target.value)}><option value="">-- Index --</option>{localColumns.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                  <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Horizon: {predHorizon}</label><input type="range" min="1" max="24" step="1" value={predHorizon} onChange={e => setPredHorizon(parseInt(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer" /></div>
                  <div><div className="flex items-center mb-2"><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Model</label><HelpIcon text="WARNING: More advanced models may not have enough data to predict. The most reliable are ARIMA and Prophet." /></div><select className="w-full border p-2 rounded bg-white" value={predModel} onChange={e => setPredModel(e.target.value)}><option value="lightgbm">LightGBM</option><option value="xgboost">XGBoost</option><option value="randomforest">Random Forest</option><option value="prophet">Prophet</option><option value="arima">ARIMA</option></select></div>
                </div>
                <div className="pt-6 border-t flex flex-col md:flex-row gap-6 md:items-start">
                  <div className="flex-1"><label className="block text-xs font-bold text-gray-500 uppercase mb-2">Features</label><div className="flex flex-wrap gap-2">{numericColumns.filter(c => c !== predTarget).map(col => (<button key={col} onClick={() => setPredFeatures(prev => prev.includes(col) ? prev.filter(c => c !== col) : [...prev, col])} className={`px-3 py-1 rounded-full text-xs font-bold border transition-colors ${predFeatures.includes(col) ? 'bg-purple-100 text-purple-700 border-purple-300' : 'bg-gray-50 text-gray-500 border-gray-200 hover:border-purple-300'}`}>{predFeatures.includes(col) ? '✓ ' : '+ '}{col}</button>))}</div></div>
                  <div className="flex gap-3 md:w-auto w-full"><button onClick={handlePredict} disabled={isLoading} className="flex-1 md:flex-none bg-purple-600 text-white font-bold py-2 px-6 rounded hover:bg-purple-700 transition shadow-md whitespace-nowrap">Train & Predict</button><button onClick={handleClearPrediction} disabled={!predResult} className="flex-1 md:flex-none bg-white text-gray-600 font-bold py-2 px-6 rounded border border-gray-300 hover:bg-gray-50 transition shadow-sm disabled:opacity-50">Clear</button></div>
                </div>
              </div>
              {predResult && (
                <div className="space-y-8 animate-fade-in-up">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                     <div className="bg-white p-4 rounded shadow border-l-4 border-blue-500"><p className="text-gray-500 text-xs font-bold uppercase">MAPE</p><p className="text-2xl font-bold">{predResult.metrics.mape}%</p></div>
                     <div className="bg-white p-4 rounded shadow border-l-4 border-green-500"><p className="text-gray-500 text-xs font-bold uppercase">RMSE</p><p className="text-2xl font-bold">{predResult.metrics.rmse}</p></div>
                     <div className="bg-white p-4 rounded shadow border-l-4 border-yellow-500"><p className="text-gray-500 text-xs font-bold uppercase">MAE</p><p className="text-2xl font-bold">{predResult.metrics.mae}</p></div>
                  </div>
                  <div className="bg-white p-6 rounded-lg shadow border border-gray-200"><h3 className="font-bold text-gray-700 mb-4">Backtest</h3><div className="h-72"><ResponsiveContainer><LineChart data={predResult.validationData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="index" /><YAxis /><Tooltip /><Legend /><ReferenceLine x={predResult.validationData.find(d => d.split === 'Test')?.index} stroke="red" strokeDasharray="3 3" /><Line type="monotone" dataKey="Actual" stroke="#9ca3af" dot={false} /><Line type="monotone" dataKey="Predicted" stroke="#ef4444" dot={false} /></LineChart></ResponsiveContainer></div></div>
                  <div className="bg-white p-6 rounded-lg shadow border border-gray-200"><h3 className="font-bold text-gray-700 mb-4">Forecast</h3><div className="h-72"><ResponsiveContainer><LineChart data={predResult.futureData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="index" /><YAxis /><Tooltip /><Legend /><ReferenceLine x={predResult.futureData.find(d => d.isFuture)?.index} stroke="green" strokeDasharray="3 3" /><Line type="monotone" dataKey="Actual" stroke="#3b82f6" dot={false} /><Line type="monotone" dataKey="Predicted" stroke="#10b981" dot={true} /></LineChart></ResponsiveContainer></div></div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};