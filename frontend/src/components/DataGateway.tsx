import React, { useState, useCallback, useMemo } from 'react';
import { useDropzone } from 'react-dropzone';
import Papa from 'papaparse';
import { 
  LineChart, Line, BarChart, Bar, ResponsiveContainer, Tooltip, YAxis 
} from 'recharts';

// --- Types ---

type AnalysisMode = 'Financial' | 'Maintenance' | 'Environmental'; 
type DataType = 'Float' | 'Integer' | 'String' | 'Date';
type NanStrategy = 'drop' | 'fill' | 'keep'; 

interface ColumnProfile {
  name: string;
  type: DataType;
  isSelected: boolean;
  makeContinuous: boolean;
  stats: {
    min?: string | number;
    max?: string | number;
    mean?: number;
    unique?: number;
    mode?: string;
    nanCount: number;
    cadence?: string; 
    pandasFreq?: string; 
    isContinuous?: boolean;
    gapCount?: number;
  };
}

interface Props {
  onAnalyze: (data: any[], fullData: any[], columns: string[]) => void;
}

// --- Helper Functions ---

// NEW: Pre-processor to strip out metadata headers and footers
const cleanCSVText = (rawText: string): string => {
  return rawText.split('\n').filter(line => {
    // Remove commas to catch cases where the row is "DATA HEADER,,,,"
    const cleanLine = line.replace(/,/g, '').trim().toUpperCase();
    return !cleanLine.includes('DATA HEADER') && !cleanLine.includes('DATA FOOTER');
  }).join('\n');
};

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

const analyzeTimeFrequency = (dates: number[]) => {
  if (dates.length < 2) return { cadence: 'N/A', pandasFreq: undefined, isContinuous: true, gapCount: 0 };
  const sorted = [...dates].sort((a, b) => a - b);
  const diffs: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    diffs.push(sorted[i] - sorted[i-1]);
  }
  const frequencyMap: Record<number, number> = {};
  let maxCount = 0;
  let modeDiff = 0;
  diffs.forEach(d => {
    const dRounded = Math.round(d / 1000) * 1000; 
    if (dRounded === 0) return; 
    frequencyMap[dRounded] = (frequencyMap[dRounded] || 0) + 1;
    if (frequencyMap[dRounded] > maxCount) {
      maxCount = frequencyMap[dRounded];
      modeDiff = dRounded;
    }
  });

  let cadence = 'Unknown';
  let pandasFreq = undefined;
  if (modeDiff >= 31536000000) { cadence = 'Yearly'; pandasFreq = 'YE'; }
  else if (modeDiff >= 2628000000) { cadence = 'Monthly'; pandasFreq = 'ME'; }
  else if (modeDiff >= 604800000) { cadence = 'Weekly'; pandasFreq = 'W'; }
  else if (modeDiff >= 86400000) { cadence = 'Daily'; pandasFreq = 'D'; }
  else if (modeDiff >= 3600000) { cadence = 'Hourly'; pandasFreq = 'h'; }
  else if (modeDiff >= 60000) { cadence = 'Minutely'; pandasFreq = 'min'; }
  else if (modeDiff >= 1000) { cadence = 'Secondly'; pandasFreq = 's'; }
  else { cadence = `${modeDiff}ms`; pandasFreq = 'ms'; }

  let gapCount = 0;
  diffs.forEach(d => { if (d > modeDiff * 1.5) gapCount++; });
  return { cadence, pandasFreq, isContinuous: gapCount === 0, gapCount };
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
    const timeAnalysis = analyzeTimeFrequency(times);
    return { min, max, mean: 0, nanCount, ...timeAnalysis };
  }
  const counts: Record<string, number> = {};
  validValues.forEach(v => { const str = String(v); counts[str] = (counts[str] || 0) + 1; });
  const unique = Object.keys(counts).length;
  const mode = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b);
  return { unique, mode, nanCount };
};

// --- Component ---

export const DataGateway: React.FC<Props> = ({ onAnalyze }) => {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<AnalysisMode>('Financial'); 
  const [nanStrategy, setNanStrategy] = useState<NanStrategy>('drop');
  const [columns, setColumns] = useState<ColumnProfile[]>([]);
  const [rawData, setRawData] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [previewCol, setPreviewCol] = useState<string | null>(null);

  const [inventory, setInventory] = useState<Record<string, { count: number, columns: string[], files: Record<string, any> }>>({});
  const [expandedAcc, setExpandedAcc] = useState<string | null>(null);
  
  const [selectedStudyVar, setSelectedStudyVar] = useState<{file: string, targetCol: string, timeCol: string} | null>(null);

  // --- UPDATED: Apply Cleaner to Single File Drop ---
  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    const uploadedFile = acceptedFiles[0];
    if (!uploadedFile) return;
    
    setFile(uploadedFile);
    setIsLoading(true);

    try {
      const rawText = await uploadedFile.text();
      const cleanedText = cleanCSVText(rawText);

      Papa.parse(cleanedText, {
        header: true, skipEmptyLines: true, dynamicTyping: true,
        complete: (results) => {
          const data = results.data as any[];
          setRawData(data);
          const fields = results.meta.fields || [];
          const profiles: ColumnProfile[] = fields.map(field => {
            const colValues = data.map(row => row[field]);
            const type = detectType(colValues);
            const stats = calculateStats(colValues, type);
            return { name: field, type, isSelected: true, makeContinuous: false, stats };
          });
          setColumns(profiles);
          setStep(2);
          setIsLoading(false);
        },
        error: (err: Error) => { console.error("Parse error:", err); setIsLoading(false); }
      });
    } catch (e) {
      console.error("Error reading file:", e);
      setIsLoading(false);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, accept: { 'text/csv': ['.csv'] }, multiple: false, noClick: true });

  // --- UPDATED: Apply Cleaner to Folder Scanner ---
  const handleFolderClick = async () => {
    try {
      // @ts-ignore - File System Access API
      const dirHandle = await window.showDirectoryPicker();
      setIsLoading(true);
      
      let hasNumberedFolders = false;
      const tempInventory: any = {};

      for await (const [folderName, folderHandle] of dirHandle.entries()) {
        if (folderHandle.kind === 'directory' && /^\d+$/.test(folderName)) {
          hasNumberedFolders = true;
          for await (const [fileName, fileHandle] of folderHandle.entries()) {
            if (fileHandle.kind === 'file' && fileName.toLowerCase().endsWith('.csv')) {
              if (!tempInventory[fileName]) {
                const file = await fileHandle.getFile();
                const rawText = await file.text();
                const cleanedText = cleanCSVText(rawText);
                
                const headers = await new Promise<string[]>((resolve) => Papa.parse(cleanedText, { header: true, preview: 1, complete: (res) => resolve(res.meta.fields || []) }));
                tempInventory[fileName] = { count: 0, columns: headers, files: {} };
              }
              tempInventory[fileName].count++;
              tempInventory[fileName].files[folderName] = fileHandle;
            }
          }
        }
      }

      if (!hasNumberedFolders) { alert('Error: No numbered folders (1 to n) found.'); setIsLoading(false); return; }
      setInventory(tempInventory);
      setStep(1);
      setIsLoading(false);
    } catch (err: any) {
      if (err.name !== 'AbortError') { console.error(err); alert("Failed to read directory."); }
      setIsLoading(false);
    }
  };

  // --- UPDATED: Apply Cleaner to Study Assembly ---
  const handleBuildStudyData = async () => {
    if (!selectedStudyVar) return;
    setIsLoading(true);
    
    try {
      const { file: targetFileName, targetCol, timeCol } = selectedStudyVar;
      const targetFiles = inventory[targetFileName].files;
      const folderKeys = Object.keys(targetFiles).sort((a, b) => parseInt(a) - parseInt(b));
      
      let assembledData: any[] = [];

      if (timeCol && timeCol !== 'none') {
        const timeMap = new Map<any, Record<string, any>>();
        
        for (const [folderNum, fileHandle] of Object.entries(targetFiles)) {
          const file = await (fileHandle as any).getFile();
          const rawText = await file.text();
          const cleanedText = cleanCSVText(rawText);
          
          const parsed = await new Promise<any[]>((resolve) => Papa.parse(cleanedText, { header: true, dynamicTyping: true, skipEmptyLines: true, complete: (res) => resolve(res.data) }));
          
          parsed.forEach(row => {
            const t = row[timeCol];
            const v = row[targetCol];
            if (t !== undefined && t !== null && t !== '') {
              if (!timeMap.has(t)) timeMap.set(t, {});
              timeMap.get(t)![folderNum] = v;
            }
          });
        }

        const sortedTimes = Array.from(timeMap.keys()).sort((a, b) => {
          const da = new Date(a).getTime();
          const db = new Date(b).getTime();
          if (!isNaN(da) && !isNaN(db)) return da - db;
          return String(a).localeCompare(String(b));
        });

        assembledData = sortedTimes.map(t => {
          const row: any = { [timeCol]: t };
          folderKeys.forEach(k => {
            row[k] = timeMap.get(t)![k] ?? null;
          });
          return row;
        });

      } else {
        const columnData: Record<string, any[]> = {};
        let maxLen = 0;
        for (const [folderNum, fileHandle] of Object.entries(targetFiles)) {
          const file = await (fileHandle as any).getFile();
          const rawText = await file.text();
          const cleanedText = cleanCSVText(rawText);
          
          const parsed = await new Promise<any[]>((resolve) => Papa.parse(cleanedText, { header: true, dynamicTyping: true, skipEmptyLines: true, complete: (res) => resolve(res.data) }));
          columnData[folderNum] = parsed.map(row => row[targetCol]);
          maxLen = Math.max(maxLen, columnData[folderNum].length);
        }
        for (let i = 0; i < maxLen; i++) {
          const row: any = {};
          for (const key of folderKeys) {
            row[key] = columnData[key][i] !== undefined ? columnData[key][i] : null;
          }
          assembledData.push(row);
        }
      }

      const csvString = Papa.unparse(assembledData);
      const studyFile = new File([csvString], `Study_${targetCol}.csv`, { type: 'text/csv' });
      setFile(studyFile);
      setRawData(assembledData);
      
      const allColsToProfile = Object.keys(assembledData[0] || {});
      const profiles: ColumnProfile[] = allColsToProfile.map(field => {
        const colValues = assembledData.map(row => row[field]);
        const type = detectType(colValues);
        const stats = calculateStats(colValues, type);
        return { name: field, type, isSelected: true, makeContinuous: false, stats };
      });
      
      setColumns(profiles);
      setStep(2);
      
    } catch (err) {
      console.error(err);
      alert("Failed to assemble study data.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleTypeChange = (index: number, newType: DataType) => {
    const updated = [...columns];
    updated[index].type = newType;
    const colValues = rawData.map(row => row[updated[index].name]);
    updated[index].stats = calculateStats(colValues, newType);
    setColumns(updated);
  };

  const toggleColumn = (index: number) => {
    const updated = [...columns];
    updated[index].isSelected = !updated[index].isSelected;
    setColumns(updated);
  };

  const toggleAll = (checked: boolean) => {
    const updated = columns.map(col => ({ ...col, isSelected: checked }));
    setColumns(updated);
  };

  const allSelected = useMemo(() => columns.length > 0 && columns.every(c => c.isSelected), [columns]);

  const toggleContinuous = (index: number) => {
    const updated = [...columns];
    updated[index].makeContinuous = !updated[index].makeContinuous;
    setColumns(updated);
  };

  const handleAnalyzeClick = async () => {
    if (!file) return;
    setIsLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      
      const selectedColNames = columns.filter(c => c.isSelected).map(c => c.name);
      
      const dateCorrections: Record<string, string> = {};
      columns.forEach(c => {
        if (c.isSelected && c.type === 'Date' && c.makeContinuous && c.stats.pandasFreq) {
          dateCorrections[c.name] = c.stats.pandasFreq;
        }
      });

      const options = { mode, selectedColumns: selectedColNames, nanStrategy, dateCorrections };
      formData.append('options', JSON.stringify(options));

      const response = await fetch('/api/analyze', { method: 'POST', body: formData });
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

  const renderPreview = (col: ColumnProfile) => {
    const isString = col.type === 'String';
    if (isString) {
      const counts: Record<string, number> = {};
      rawData.forEach(row => {
        const val = String(row[col.name] ?? 'NaN');
        counts[val] = (counts[val] || 0) + 1;
      });
      const data = Object.entries(counts).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 10);
      return (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
            <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} cursor={{ fill: '#f1f5f9' }} />
            <Bar dataKey="count" fill="#93c5fd" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      );
    } else {
      const isDate = col.type === 'Date';
      const stride = Math.max(1, Math.floor(rawData.length / 200)); 
      const data = rawData.filter((_, i) => i % stride === 0).map((row, i) => {
        let val = row[col.name];
        if (val === null || val === undefined) return { index: i, value: null };
        if (isDate) val = new Date(val).getTime();
        return { index: i, value: Number(val) };
      });

      return (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
            <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} labelFormatter={() => ''} />
            <YAxis domain={['auto', 'auto']} hide />
            <Line type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      );
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto font-sans text-gray-800">
      
      {/* --- STEP 0: ENTRY ZONE --- */}
      {step === 0 && (
        <div 
          {...getRootProps({ onClick: handleFolderClick })} 
          className={`border-2 border-dashed p-10 text-center cursor-pointer rounded-xl transition-all ${isDragActive ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400 bg-white'}`}
        >
          <input {...getInputProps()} />
          <svg className="mx-auto h-12 w-12 text-gray-400 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
             <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
          <p className="text-lg font-medium text-gray-600">
            Drag & drop your .csv file
            <br/><span className="text-sm font-normal text-gray-500">or</span><br/>
            <span className="text-blue-600 hover:underline">click here</span> to navigate to study results folder
          </p>
          {isLoading && <p className="mt-4 text-blue-600 font-bold animate-pulse">Scanning files...</p>}
        </div>
      )}

      {/* --- STEP 1: FOLDER CONFIGURATION --- */}
      {step === 1 && (
        <div className="animate-fade-in-up">
            <div className="mb-6 p-6 bg-white rounded-lg border shadow-sm">
                <div className="flex justify-between items-center mb-6">
                    <div>
                        <h3 className="text-xl font-bold text-gray-800 mb-1">Study Results Found</h3>
                        <p className="text-sm text-gray-500">Configure how you want to extract and align the variables across all folders.</p>
                    </div>
                    <button onClick={() => {setStep(0); setInventory({}); setSelectedStudyVar(null);}} className="text-gray-500 hover:text-gray-800 font-medium">Cancel</button>
                </div>

                <div className="border border-gray-200 rounded-lg overflow-hidden bg-gray-50">
                    {Object.entries(inventory).map(([fileName, data]) => (
                        <div key={fileName} className="border-b border-gray-200 last:border-b-0">
                            <button onClick={() => setExpandedAcc(expandedAcc === fileName ? null : fileName)} className="w-full px-4 py-3 flex justify-between items-center hover:bg-gray-100 transition-colors">
                                <span className="font-bold text-gray-700">{fileName}</span>
                                <div className="flex items-center gap-3">
                                    <span className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded-full font-medium">Found in {data.count} folders</span>
                                    <span className="text-gray-400">{expandedAcc === fileName ? '▲' : '▼'}</span>
                                </div>
                            </button>

                            {expandedAcc === fileName && (
                                <div className="p-6 bg-white border-t border-gray-100 flex flex-col md:flex-row gap-6">
                                    <div className="flex-1">
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-2">1. Target Variable (Required)</label>
                                        <select 
                                            className="w-full border p-2 rounded bg-gray-50"
                                            value={selectedStudyVar?.file === fileName ? selectedStudyVar.targetCol : ''}
                                            onChange={(e) => setSelectedStudyVar({ file: fileName, targetCol: e.target.value, timeCol: selectedStudyVar?.file === fileName ? selectedStudyVar.timeCol : 'none' })}
                                        >
                                            <option value="" disabled>-- Select Target --</option>
                                            {data.columns.map(c => <option key={`target-${c}`} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                    <div className="flex-1">
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-2">2. Time Variable (Align Cadences)</label>
                                        <select 
                                            className="w-full border p-2 rounded bg-gray-50"
                                            value={selectedStudyVar?.file === fileName ? selectedStudyVar.timeCol : 'none'}
                                            onChange={(e) => setSelectedStudyVar({ file: fileName, targetCol: selectedStudyVar?.targetCol || data.columns[0], timeCol: e.target.value })}
                                            disabled={selectedStudyVar?.file !== fileName}
                                        >
                                            <option value="none">-- Index Based (No Time Alignment) --</option>
                                            {data.columns.map(c => <option key={`time-${c}`} value={c}>{c}</option>)}
                                        </select>
                                    </div>
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                <div className="mt-8 flex justify-end">
                    <button onClick={handleBuildStudyData} disabled={!selectedStudyVar || isLoading} className={`text-white text-lg px-12 py-3 rounded font-bold shadow transition-all ${!selectedStudyVar || isLoading ? 'bg-gray-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700 hover:shadow-lg'}`}>
                        {isLoading ? 'Assembling Data...' : 'Next →'}
                    </button>
                </div>
            </div>
        </div>
      )}


      {/* --- STEP 2: DATA INSPECTION --- */}
      {step === 2 && file && (
        <div className="animate-fade-in-up">
          <div className="flex justify-between items-end mb-6">
              <div className="p-4 bg-white rounded border shadow-sm inline-block">
                <h3 className="font-bold text-gray-700 mb-2">Timeseries Type</h3>
                <div className="flex gap-6">
                  {['Financial', 'Maintenance', 'Environmental'].map(m => (
                    <label key={m} className="flex items-center cursor-pointer">
                      <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m as AnalysisMode)} className="mr-2 text-blue-600 focus:ring-blue-500"/>
                      <span className="capitalize">{m}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="text-right">
                  <p className="text-2xl font-bold text-green-700">✓ Data Loaded</p>
                  <p className="text-sm text-gray-500">{file.name}</p>
              </div>
          </div>

          <div className="bg-white rounded-lg border shadow-sm overflow-hidden mb-8">
            <div className="bg-gray-100 px-6 py-3 border-b font-bold text-gray-700 grid grid-cols-12 gap-4 text-sm items-center">
              <div className="col-span-1 text-center flex flex-col items-center justify-center">
                <span className="mb-1">Use?</span>
                <div className="flex items-center gap-1"><span className="text-xs text-gray-500">(All)</span><input type="checkbox" checked={allSelected} onChange={(e) => toggleAll(e.target.checked)} className="w-4 h-4 text-blue-600 rounded cursor-pointer"/></div>
              </div>
              <div className="col-span-3">Variable Name</div>
              <div className="col-span-2">Type</div>
              <div className="col-span-6">Summary Statistics</div>
            </div>

            <div className="flex flex-col max-h-[500px] overflow-y-auto">
              {columns.map((col, idx) => (
                <div key={col.name} className="flex flex-col border-b border-gray-100 last:border-0">
                  <div className={`grid grid-cols-12 gap-4 px-6 py-3 items-center hover:bg-blue-50 transition-colors ${!col.isSelected ? 'opacity-50 grayscale' : ''}`}>
                    <div className="col-span-1 text-center">
                      <input type="checkbox" checked={col.isSelected} onChange={() => toggleColumn(idx)} className="w-5 h-5 text-blue-600 rounded cursor-pointer"/>
                    </div>
                    
                    <div className="col-span-3 font-medium text-gray-800 flex items-center gap-2 truncate" title={col.name}>
                      <span className="truncate">{col.name}</span>
                      <button onClick={() => setPreviewCol(previewCol === col.name ? null : col.name)} className={`p-1 rounded transition-colors focus:outline-none ${previewCol === col.name ? 'text-blue-600 bg-blue-100' : 'text-gray-400 hover:text-blue-600 hover:bg-blue-50'}`} title="Toggle Data Preview">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      </button>
                    </div>

                    <div className="col-span-2">
                      <select value={col.type} onChange={(e) => handleTypeChange(idx, e.target.value as DataType)} className="w-full border-gray-300 rounded text-sm py-1 px-2 bg-gray-50">
                        <option value="Float">Float</option>
                        <option value="Integer">Integer</option>
                        <option value="String">String</option>
                        <option value="Date">Date</option>
                      </select>
                    </div>
                    
                    <div className="col-span-6 text-sm text-gray-600 flex flex-wrap gap-3 items-center">
                      {col.stats.nanCount > 0 && <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded text-xs font-bold">{col.stats.nanCount} NaNs</span>}
                      {(col.type === 'Float' || col.type === 'Integer') && (<><span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded text-xs">Min: <b>{col.stats.min}</b></span><span className="bg-green-100 text-green-800 px-2 py-0.5 rounded text-xs">Mean: <b>{col.stats.mean}</b></span><span className="bg-gray-100 text-gray-800 px-2 py-0.5 rounded text-xs">Max: <b>{col.stats.max}</b></span></>)}
                      
                      {col.type === 'Date' && (
                        <>
                          <span className="text-xs text-gray-500">{col.stats.min} to {col.stats.max}</span>
                          <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded text-xs font-bold">{col.stats.cadence}</span>
                          {col.stats.isContinuous ? (
                            <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded text-xs font-bold border border-green-200">Continuous ✓</span>
                          ) : (
                            <>
                               <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-xs font-bold border border-yellow-200">⚠ {col.stats.gapCount} Gaps</span>
                               <label className="flex items-center gap-1 cursor-pointer bg-blue-50 px-2 py-0.5 rounded border border-blue-200 hover:bg-blue-100 transition-colors">
                                  <input type="checkbox" checked={col.makeContinuous} onChange={() => toggleContinuous(idx)} className="w-4 h-4 text-blue-600 rounded" />
                                  <span className="text-xs font-bold text-blue-700">Make Continuous?</span>
                               </label>
                            </>
                          )}
                        </>
                      )}
                      {col.type === 'String' && <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-xs">Unique: <b>{col.stats.unique}</b></span>}
                    </div>
                  </div>

                  {previewCol === col.name && (
                    <div className="bg-slate-50 border-t border-gray-100 p-4 shadow-inner animate-fade-in">
                      <div className="flex justify-between items-center mb-2">
                        <h5 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                          Data Distribution Preview 
                          <span className="normal-case font-normal ml-2 text-gray-400">({col.type === 'String' ? 'Top Frequencies' : 'Downsampled Signal'})</span>
                        </h5>
                      </div>
                      <div className="h-28 w-full bg-white border rounded p-2">
                        {renderPreview(col)}
                      </div>
                    </div>
                  )}

                </div>
              ))}
            </div>
          </div>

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
                <label className="flex items-center cursor-pointer bg-white px-3 py-2 rounded border border-gray-300 hover:border-blue-400">
                    <input type="radio" name="nanStrategy" checked={nanStrategy === 'keep'} onChange={() => setNanStrategy('keep')} className="mr-2 text-yellow-500 focus:ring-yellow-500"/>
                    <span className="text-sm">Keep NaNs</span>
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