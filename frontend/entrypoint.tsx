import React, { useState, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import Papa from 'papaparse'; // Import PapaParse

// ... (Previous Type Definitions remain the same)

export const DataGateway: React.FC = () => {
  const [setup, setSetup] = useState<UploadState>({
    file: null,
    mode: 'single',
    keepAllColumns: true,
    selectedColumns: [],
    availableColumns: [] // This will get populated on drop
  });

  const onDrop = useCallback((acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    
    // Parse ONLY the first row (header) to save memory/time
    Papa.parse(file, {
      preview: 1, // Stop after the first row
      header: true, // Treat first row as keys
      complete: (results) => {
        // results.meta.fields contains the column names
        const columns = results.meta.fields || [];
        
        setSetup(prev => ({
          ...prev, 
          file: file,
          availableColumns: columns,
          // Reset selection on new file drop
          selectedColumns: [] 
        }));
      },
      error: (error) => {
        console.error("Error parsing CSV:", error);
      }
    });
  }, []);

  const { getRootProps, getInputProps } = useDropzone({ 
    onDrop, 
    accept: { 'text/csv': ['.csv'] },
    multiple: false 
  });

  // Toggle column selection
  const handleColumnToggle = (columnName: string) => {
    setSetup(prev => {
      const isSelected = prev.selectedColumns.includes(columnName);
      if (isSelected) {
        return { ...prev, selectedColumns: prev.selectedColumns.filter(c => c !== columnName) };
      } else {
        return { ...prev, selectedColumns: [...prev.selectedColumns, columnName] };
      }
    });
  };

  return (
    <div className="p-8 max-w-4xl mx-auto font-sans text-gray-800">
      
      {/* 1. DROP ZONE */}
      <div 
        {...getRootProps()} 
        className={`border-2 border-dashed p-10 text-center cursor-pointer rounded-xl transition-all
          ${setup.file ? 'border-green-500 bg-green-50' : 'border-gray-300 hover:border-blue-400 hover:bg-gray-50'}`}
      >
        <input {...getInputProps()} />
        {setup.file ? (
          <div>
            <p className="text-xl font-bold text-green-700">✓ {setup.file.name}</p>
            <p className="text-sm text-gray-500 mt-1">{(setup.file.size / 1024).toFixed(1)} KB</p>
          </div>
        ) : (
          <div>
             <p className="text-lg font-medium">Drag & drop your time series .csv here</p>
             <p className="text-sm text-gray-400 mt-2">or click to browse files</p>
          </div>
        )}
      </div>

      {/* 2. REFINEMENT OPTIONS (Only visible after upload) */}
      {setup.file && (
        <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-8 animate-fade-in-up">
          
          {/* LEFT: Analysis Mode */}
          <div className="bg-white p-4 rounded shadow-sm border">
            <h3 className="font-bold border-b pb-2 mb-3 text-gray-700">1. Analysis Type</h3>
            <div className="space-y-2">
              {['single', 'multivariate', 'multiple'].map((m) => (
                <label key={m} className="flex items-center space-x-2 cursor-pointer">
                  <input 
                    type="radio" 
                    name="mode" 
                    value={m} 
                    checked={setup.mode === m} 
                    onChange={() => setSetup({...setup, mode: m as any})}
                    className="text-blue-600 focus:ring-blue-500"
                  />
                  <span className="capitalize">{m.replace('multiple', 'Multiple Series')}</span>
                </label>
              ))}
            </div>
          </div>

          {/* MIDDLE: Column Selection */}
          <div className="bg-white p-4 rounded shadow-sm border">
            <h3 className="font-bold border-b pb-2 mb-3 text-gray-700">2. Select Columns</h3>
            <div className="mb-3">
              <span className="text-sm mr-3">Keep all columns?</span>
              <label className="mr-3 inline-flex items-center">
                <input 
                  type="radio" 
                  checked={setup.keepAllColumns} 
                  onChange={() => setSetup({...setup, keepAllColumns: true})} 
                  className="mr-1"
                /> Yes
              </label>
              <label className="inline-flex items-center">
                <input 
                  type="radio" 
                  checked={!setup.keepAllColumns} 
                  onChange={() => setSetup({...setup, keepAllColumns: false})} 
                  className="mr-1"
                /> No
              </label>
            </div>
            
            {/* The Multi-select List */}
            {!setup.keepAllColumns && (
              <div className="h-32 overflow-y-auto border rounded p-2 bg-gray-50">
                {setup.availableColumns.length > 0 ? (
                  setup.availableColumns.map(col => (
                    <label key={col} className="flex items-center space-x-2 mb-1 cursor-pointer hover:bg-gray-200 p-1 rounded">
                      <input 
                        type="checkbox" 
                        checked={setup.selectedColumns.includes(col)}
                        onChange={() => handleColumnToggle(col)}
                        className="rounded text-blue-600"
                      />
                      <span className="text-sm truncate" title={col}>{col}</span>
                    </label>
                  ))
                ) : (
                  <p className="text-red-500 text-xs">No headers found.</p>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: Action */}
          <div className="flex items-center justify-center">
            <button 
              onClick={() => alert("Ready to send to Python: " + JSON.stringify(setup))}
              disabled={!setup.keepAllColumns && setup.selectedColumns.length === 0}
              className={`px-8 py-3 rounded-lg font-bold shadow-md transition-all transform hover:scale-105
                ${(!setup.keepAllColumns && setup.selectedColumns.length === 0) 
                  ? 'bg-gray-300 cursor-not-allowed text-gray-500' 
                  : 'bg-blue-600 text-white hover:bg-blue-700'}`}
            >
              Analyze! →
            </button>
          </div>
        </div>
      )}
    </div>
  );
};