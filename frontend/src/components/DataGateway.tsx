import React, { useState, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import Papa from 'papaparse';

// --- Types ---

type AnalysisMode = 'single' | 'multivariate' | 'multiple';
type DataType = 'Float' | 'Integer' | 'String' | 'Date';
type NanStrategy = 'drop' | 'fill';

interface ColumnProfile {
  name: string;
  type: DataType;
  isSelected: boolean;
  stats: {
    min?: string | number;
    max?: string | number;
    mean?: number;
    unique?: number;
    mode?: string;
    nanCount: number;
    // New Time Series specific stats
    cadence?: string; 
    isContinuous?: boolean;
    gapCount?: number;
  };
}

interface Props {
  onAnalyze: (data: any[], fullData: any[], columns: string[]) => void;
}

// --- Helper Functions ---

const detectType = (values: any[]): DataType => {
  const sample = values.find(v => v !== null && v !== undefined && v !== '');
  if (sample === undefined) return 'String';
  if (!Number.isFinite(sample) && !isNaN(Date.parse(sample))) return 'Date';
  if (Number.isFinite(sample) || (!isNaN(parseFloat(sample)) && isFinite(sample))) {
    const isInt = values.every(v => {
      if (v === null || v === '' || v === undefined) return true;
      const num = parseFloat(v);
      return Number.isInteger(num);
    });
    return isInt ? 'Integer' : 'Float';
  }
  return 'String';
};

// NEW: Advanced Date Analysis
const analyzeTimeFrequency = (dates: number[]) => {
  if (dates.length < 2) return { cadence: 'N/A', isContinuous: true, gapCount: 0 };

  // 1. Sort timestamps
  const sorted = [...dates].sort((a, b) => a - b);
  
  // 2. Calculate diffs
  const diffs: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    diffs.push(sorted[i] - sorted[i-1]);
  }

  // 3. Find the Mode (Most common difference)
  const frequencyMap: Record<number, number> = {};
  let maxCount = 0;
  let modeDiff = 0;

  diffs.forEach(d => {
    // Round to nearest second to handle slight jitter
    const dRounded = Math.round(d / 1000) * 1000; 
    if (dRounded === 0) return; // Ignore duplicates
    frequencyMap[dRounded] = (frequencyMap[dRounded] || 0) + 1;
    if (frequencyMap[dRounded] > maxCount) {
      maxCount = frequencyMap[dRounded];
      modeDiff = dRounded;
    }
  });

  // 4. Translate Mode to Human String
  let cadence = 'Unknown';
  if (modeDiff >= 31536000000) cadence = 'Yearly';
  else if (modeDiff >= 2628000000) cadence = 'Monthly'; // Approx
  else if (modeDiff >= 604800000) cadence = 'Weekly';
  else if (modeDiff >= 86400000) cadence = 'Daily';
  else if (modeDiff >= 3600000) cadence = 'Hourly';
  else if (modeDiff >= 60000) cadence = 'Minutely';
  else if (modeDiff >= 1000) cadence = 'Secondly';
  else cadence = `${modeDiff}ms`;

  // 5. Check for Gaps (Discontinuity)
  // We allow a small tolerance (1.1x) to avoid flagging leap seconds or minor drift
  let gapCount = 0;
  diffs.forEach(d => {
    if (d > modeDiff * 1.5) { // 1.5x tolerance
      gapCount++;
    }
  });

  return { cadence, isContinuous: gapCount === 0, gapCount };
};

const calculateStats = (values: any[], type: DataType) => {
  const nanCount = values.filter(v => v === null || v === undefined || v === '').length;
  const validValues = values.filter(v => v !== null && v !== undefined && v !== '');
  
  if (validValues.length === 0) return { nanCount };

  if (type === 'Float' || type === 'Integer') {
    const nums = validValues.map(v => parseFloat(v));
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = parseFloat((sum / nums.length).toFixed(2));
    return { min, max, mean, nanCount };
  }

  if (type === 'Date') {
    const times = validValues.map(v => new Date(v).getTime()).filter(t => !isNaN(t));
    if (times.length === 0) return { nanCount };
    
    const min = new Date(Math.min(...times)).toISOString().split('T')[0];
    const max = new Date(Math.max(...times)).toISOString().split('T')[0];
    
    // Call the new helper
    const timeAnalysis = analyzeTimeFrequency(times);
    
    return { 
      min, max, mean: 0, nanCount, 
      ...timeAnalysis 
    };
  }

  // String Stats
  const counts: Record<string, number> = {};
  validValues.forEach(v => {
    const str = String(v);
    counts[str] = (counts[str] || 0) + 1;
  });
  const unique = Object.keys(counts).length;
  const mode = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b);

  return { unique, mode, nanCount };
};

// --- Component ---

export const DataGateway: React.FC<Props> = ({ onAnalyze }) => {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<AnalysisMode>('single');
  const [nanStrategy, setNanStrategy] = useState<NanStrategy>('drop');
  const [columns, setColumns] = useState<ColumnProfile[]>([]);
  const [rawData, setRawData] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const onDrop = useCallback((acceptedFiles: File[]) => {
    const uploadedFile = acceptedFiles[0];
    setFile(uploadedFile);

    Papa.parse(uploadedFile, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
      complete: (results) => {
        const data = results.data as any[];
        setRawData(data);

        const fields = results.meta.fields || [];
        const profiles: ColumnProfile[] = fields.map(field => {
          const colValues = data.map(row => row[field]);
          const type = detectType(colValues);
          const stats = calculateStats(colValues, type);
          return { name: field, type, isSelected: true, stats };
        });
        setColumns(profiles);
      },
      error: (err: Error) => console.error("Parse error:", err)
    });
  }, []);

  const { getRootProps, getInputProps } = useDropzone({ onDrop, accept: { 'text/csv': ['.csv'] }, multiple: false });

  const handleTypeChange = (index: number, newType: DataType) => {
    const updated = [...columns];
    updated[index].type = newType;
    // Recalculate stats for the new type (important if switching string -> date)
    const colValues = rawData.map(row => row[updated[index].name]);
    updated[index].stats = calculateStats(colValues, newType);
    setColumns(updated);
  };

  const toggleColumn = (index: number) => {
    const updated = [...columns];
    updated[index].isSelected = !updated[index].isSelected;
    setColumns(updated);
  };

  const handleAnalyzeClick = async () => {
    if (!file) return;
    setIsLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const selectedColNames = columns.filter(c => c.isSelected).map(c => c.name);
      const options = { mode, selectedColumns: selectedColNames, nanStrategy };
      formData.append('options', JSON.stringify(options));

      const response = await fetch('http://localhost:5000/api/analyze', { method: 'POST', body: formData });
      if (!response.ok) throw new Error(response.statusText);

      const result = await response.json();
      onAnalyze(result.data, result.full_data, result.columns);
    } catch (error) {
      console.error(error);
      alert("Failed to analyze data.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto font-sans text-gray-800">
      
      {/* 1. DROP ZONE */}
      <div {...getRootProps()} className={`border-2 border-dashed p-10 text-center cursor-pointer rounded-xl transition-all ${file ? 'border-green-500 bg-green-50' : 'border-gray-300 hover:border-blue-400'}`}>
        <input {...getInputProps()} />
        {file ? (
          <div><p className="text-xl font-bold text-green-700">✓ {file.name}</p><p className="text-sm text-gray-500">{(file.size / 1024).toFixed(1)} KB • {rawData.length} rows</p></div>
        ) : (
          <p className="text-lg">Drag & drop your .csv file here</p>
        )}
      </div>

      {file && (
        <div className="mt-8 animate-fade-in-up">
          {/* 2. ANALYSIS TYPE */}
          <div className="mb-6 p-4 bg-white rounded border shadow-sm">
            <h3 className="font-bold text-gray-700 mb-2">Analysis Structure</h3>
            <div className="flex gap-6">
              {['single', 'multivariate', 'multiple'].map(m => (
                <label key={m} className="flex items-center cursor-pointer">
                  <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m as AnalysisMode)} className="mr-2 text-blue-600 focus:ring-blue-500"/>
                  <span className="capitalize">{m} Time Series</span>
                </label>
              ))}
            </div>
          </div>

          {/* 3. VARIABLE INSPECTION TABLE */}
          <div className="bg-white rounded-lg border shadow-sm overflow-hidden mb-8">
            <div className="bg-gray-100 px-6 py-3 border-b font-bold text-gray-700 grid grid-cols-12 gap-4 text-sm">
              <div className="col-span-1 text-center">Use</div>
              <div className="col-span-3">Variable Name</div>
              <div className="col-span-2">Type</div>
              <div className="col-span-6">Summary Statistics</div>
            </div>

            <div className="divide-y divide-gray-100 max-h-[500px] overflow-y-auto">
              {columns.map((col, idx) => (
                <div key={col.name} className={`grid grid-cols-12 gap-4 px-6 py-3 items-center hover:bg-blue-50 transition-colors ${!col.isSelected ? 'opacity-50 grayscale' : ''}`}>
                  <div className="col-span-1 text-center"><input type="checkbox" checked={col.isSelected} onChange={() => toggleColumn(idx)} className="w-5 h-5 text-blue-600 rounded cursor-pointer"/></div>
                  <div className="col-span-3 font-medium text-gray-800 truncate" title={col.name}>{col.name}</div>
                  <div className="col-span-2"><select value={col.type} onChange={(e) => handleTypeChange(idx, e.target.value as DataType)} className="w-full border-gray-300 rounded text-sm py-1 px-2 bg-gray-50"><option value="Float">Float</option><option value="Integer">Integer</option><option value="String">String</option><option value="Date">Date</option></select></div>
                  
                  <div className="col-span-6 text-sm text-gray-600 flex flex-wrap gap-3 items-center">
                    {/* NaN Tag */}
                    {col.stats.nanCount > 0 && <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded text-xs font-bold">{col.stats.nanCount} NaNs</span>}
                    
                    {/* Numeric Stats */}
                    {(col.type === 'Float' || col.type === 'Integer') && (
                      <>
                        <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded text-xs">Min: <b>{col.stats.min}</b></span>
                        <span className="bg-green-100 text-green-800 px-2 py-0.5 rounded text-xs">Mean: <b>{col.stats.mean}</b></span>
                        <span className="bg-gray-100 text-gray-800 px-2 py-0.5 rounded text-xs">Max: <b>{col.stats.max}</b></span>
                      </>
                    )}
                    
                    {/* NEW: Date Stats (Cadence & Continuity) */}
                    {col.type === 'Date' && (
                      <>
                        <span className="text-xs text-gray-500">{col.stats.min} to {col.stats.max}</span>
                        <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded text-xs font-bold">{col.stats.cadence}</span>
                        {col.stats.isContinuous ? (
                          <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded text-xs font-bold border border-green-200">Continuous ✓</span>
                        ) : (
                          <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-xs font-bold border border-yellow-200">
                             ⚠ {col.stats.gapCount} Gaps
                          </span>
                        )}
                      </>
                    )}

                    {col.type === 'String' && <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-xs">Unique: <b>{col.stats.unique}</b></span>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. ACTIONS */}
          <div className="flex flex-col md:flex-row items-center justify-between p-6 bg-gray-50 rounded-lg border shadow-inner">
            <div className="mb-4 md:mb-0">
              <h4 className="font-bold text-gray-700 text-sm uppercase mb-2">Clean Missing Data (NaNs)</h4>
              <div className="flex gap-4">
                <label className="flex items-center cursor-pointer bg-white px-3 py-2 rounded border border-gray-300 hover:border-blue-400">
                  <input type="radio" name="nanStrategy" checked={nanStrategy === 'drop'} onChange={() => setNanStrategy('drop')} className="mr-2 text-red-600 focus:ring-red-500"/>
                  <span className="text-sm">Drop Rows</span>
                </label>
                <label className="flex items-center cursor-pointer bg-white px-3 py-2 rounded border border-gray-300 hover:border-blue-400">
                  <input type="radio" name="nanStrategy" checked={nanStrategy === 'fill'} onChange={() => setNanStrategy('fill')} className="mr-2 text-green-600 focus:ring-green-500"/>
                  <span className="text-sm">Fill (Forward/Mean)</span>
                </label>
              </div>
            </div>
            <button onClick={handleAnalyzeClick} disabled={columns.filter(c => c.isSelected).length === 0 || isLoading} className={`text-white text-lg px-12 py-3 rounded-full font-bold shadow-lg transition-all ${isLoading ? 'bg-gray-500 cursor-wait' : 'bg-blue-600 hover:bg-blue-700 hover:scale-105'} disabled:bg-gray-400 disabled:scale-100`}>
              {isLoading ? 'Processing...' : 'Analyze Data →'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};