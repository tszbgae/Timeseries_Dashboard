import { useState } from 'react';
import { DataGateway } from './components/DataGateway';
import { Dashboard } from './components/Dashboard';

function App() {
  const [appState, setAppState] = useState<{
    page: 'gateway' | 'dashboard';
    data: any[];
    fullData: any[];
    columns: string[];
  }>({
    page: 'gateway',
    data: [],
    fullData: [],
    columns: []
  });

  const handleDataReady = (data: any[], fullData: any[], columns: string[]) => {
    setAppState({
      page: 'dashboard',
      data,
      fullData,
      columns
    });
  };

  const handleReset = () => {
    setAppState({
      page: 'gateway',
      data: [],
      fullData: [],
      columns: []
    });
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {appState.page === 'gateway' ? (
        <div className="py-10">
          <h1 className="text-3xl font-bold text-center text-gray-800 mb-10">
            Time Series Analysis Dashboard
          </h1>
          <DataGateway onAnalyze={handleDataReady} />
        </div>
      ) : (
        <Dashboard 
          data={appState.data} 
          fullData={appState.fullData} 
          columns={appState.columns}
          onBack={handleReset} 
        />
      )}
    </div>
  );
}

export default App;