import os
import pandas as pd
import numpy as np
import json
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from statsmodels.tsa.seasonal import seasonal_decompose

from darts import TimeSeries
from darts.models import (
    LightGBMModel, 
    XGBModel, 
    RandomForest, 
    Prophet, 
    ARIMA
)
from darts.metrics import mape, rmse, mae
from scipy.signal import savgol_filter

app = Flask(__name__, static_folder='dist', static_url_path='')
CORS(app, resources={r"/api/*": {"origins": "*"}})

# --- HELPER: Downsampling ---
def smart_downsample(df, target_points=2000):
    if len(df) <= target_points:
        return df
    
    chunk_size = len(df) // target_points
    
    # numeric_only=False allows us to try to aggregate everything, 
    # but mean() will fail on strings. Since we encoded strings to ints 
    # BEFORE calling this, mean() will work on them (which is acceptable for ordinal trends).
    downsampled = df.groupby(np.arange(len(df)) // chunk_size).mean(numeric_only=True)
    
    # Restore Date Column (Representative date for the chunk)
    for col in df.columns:
        if col.lower() in ['date', 'timestamp', 'time', 'year']:
            original_dates = df[col].iloc[::chunk_size].reset_index(drop=True)
            min_len = min(len(downsampled), len(original_dates))
            downsampled = downsampled.iloc[:min_len]
            downsampled[col] = original_dates.iloc[:min_len].values
            break
            
    return downsampled

# --- ROUTES ---

@app.route('/')
def serve():
    return send_from_directory(app.static_folder, 'index.html')

@app.route('/api/analyze', methods=['POST'])
def analyze_data():
    try:
        if 'file' not in request.files:
            return jsonify({"error": "No file uploaded"}), 400
        
        file = request.files['file']
        options = json.loads(request.form.get('options', '{}'))
        selected_columns = options.get('selectedColumns', [])
        
        # Get missing data strategy
        nan_strategy = options.get('nanStrategy', 'drop')

        # 1. LOAD FULL DATAFRAME
        df = pd.read_csv(file)
        
        # Filter Columns
        if selected_columns:
            existing_cols = [c for c in selected_columns if c in df.columns]
            df = df[existing_cols]

        # --- THE FIX: HANDLE JAGGED ARRAYS / NaNs ---
        if nan_strategy == 'drop':
            df = df.dropna()
            # Failsafe if varying lengths wipe out the whole dataset
            if df.empty:
                return jsonify({"error": "All rows were dropped because of mismatched lengths. Try selecting 'Fill' or 'Keep NaNs' below!"}), 400
        elif nan_strategy == 'fill':
            df = df.ffill().bfill()
            num_cols = df.select_dtypes(include=['number']).columns
            df[num_cols] = df[num_cols].fillna(0)
            df = df.fillna("")
        elif nan_strategy == 'keep':
            # Do nothing! pd.notnull(df) where() clause below turns NaNs to Nones for JSON.
            pass
        # --------------------------------------------

        # 2. DATE PARSING
        date_col_name = None
        for col in df.columns:
            if df[col].dtype == 'object':
                try:
                    pd.to_datetime(df[col], errors='raise')
                    df[col] = pd.to_datetime(df[col])
                    date_col_name = col
                except:
                    pass 

        # 3. ORDINAL ENCODING
        encoding_map = {}
        for col in df.columns:
            if df[col].dtype == 'object' and col != date_col_name:
                df[col] = df[col].astype('category')
                mapping = dict(enumerate(df[col].cat.categories))
                encoding_map[col] = {v: k for k, v in mapping.items()}
                df[col] = df[col].cat.codes

        # 4. PREPARE FULL DATA
        full_df = df.copy()
        if date_col_name:
            full_df[date_col_name] = full_df[date_col_name].dt.strftime('%Y-%m-%d')
        
        # Convert Remaining NaNs to None for JSON serialization
        full_df = full_df.where(pd.notnull(full_df), None)
        full_data_json = full_df.to_dict(orient='records')

        # 5. PREPARE DOWNSAMPLED DATA (For Graphing)
        if len(df) > 2000:
            df_down = smart_downsample(df, target_points=2000)
        else:
            df_down = df

        if date_col_name and date_col_name in df_down:
             df_down[date_col_name] = df_down[date_col_name].dt.strftime('%Y-%m-%d')
             
        df_down = df_down.where(pd.notnull(df_down), None)
        downsampled_json = df_down.to_dict(orient='records')

        # 6. RETURN BOTH
        return jsonify({
            "status": "success",
            "columns": list(df.columns),
            "data": downsampled_json,      
            "full_data": full_data_json,   
            "mappings": encoding_map,      
            "rows": len(full_df)
        })

    except Exception as e:
        print(f"CRITICAL SERVER ERROR: {str(e)}")
        import traceback
        traceback.print_exc()
        return jsonify({"error": str(e)}), 500

@app.route('/api/decompose', methods=['POST'])
def decompose_data():
    # ... (Keep your existing decompose_data function here) ...
    # Note: Since the frontend will now send encoded numbers for string cols,
    # the existing decompose logic will handle them fine as numbers!
    try:
        req_data = request.json
        series_data = req_data.get('data', [])
        column_name = req_data.get('column', 'value')
        
        df = pd.DataFrame(series_data)
        
        # DOWNSAMPLE
        if len(df) > 1000:
             df = smart_downsample(df, target_points=1000)

        df[column_name] = pd.to_numeric(df[column_name], errors='coerce')
        df = df.dropna(subset=[column_name])

        period = req_data.get('period', 12)
        if len(df) < (period * 2): period = 2

        decomposition = seasonal_decompose(df[column_name], model='additive', period=period, extrapolate_trend='freq')

        result = {
            "observed": decomposition.observed.tolist(),
            "trend": decomposition.trend.tolist(),
            "seasonal": decomposition.seasonal.tolist(),
            "residual": decomposition.resid.tolist()
        }
        return jsonify({"status": "success", "results": result})

    except Exception as e:
        print(f"Decomposition Error: {e}")
        return jsonify({"error": str(e)}), 500

@app.route('/api/predict', methods=['POST'])
def predict_data():
    try:
        req = request.json
        full_data = req.get('data', [])
        target_col = req.get('targetColumn')
        feature_cols = req.get('featureColumns', [])
        date_col = req.get('dateColumn')
        horizon = int(req.get('horizon', 12))
        model_name = req.get('model', 'lightgbm').lower()

        if not full_data or not target_col:
            return jsonify({"error": "Missing data or target column"}), 400

        # 1. Prepare DataFrame
        df = pd.DataFrame(full_data)
        df[target_col] = pd.to_numeric(df[target_col], errors='coerce')
        df = df.dropna(subset=[target_col])

        # 2. Create TimeSeries (Target)
        try:
            if date_col and date_col in df.columns:
                df[date_col] = pd.to_datetime(df[date_col])
                df = df.sort_values(by=date_col)
                series = TimeSeries.from_dataframe(df, time_col=date_col, value_cols=target_col, fill_missing_dates=True, freq=None)
            else:
                series = TimeSeries.from_dataframe(df, value_cols=target_col)
        except:
            series = TimeSeries.from_dataframe(df, value_cols=target_col)

        # 3. Handle Covariates (Features)
        past_covariates = None
        if feature_cols:
            for f in feature_cols:
                df[f] = pd.to_numeric(df[f], errors='coerce')
            df = df.fillna(0)
            try:
                if date_col:
                    past_covariates = TimeSeries.from_dataframe(df, time_col=date_col, value_cols=feature_cols, fill_missing_dates=True, freq=None)
                else:
                    past_covariates = TimeSeries.from_dataframe(df, value_cols=feature_cols)
            except:
                pass

        # 4. CONFIGURE MODEL
        lags = 12
        
        # Define which models allow past_covariates
        supports_past_covariates = model_name in ['lightgbm', 'xgboost', 'randomforest']
        
        # If model doesn't support them, ensure we pass None
        model_covariates = past_covariates if supports_past_covariates else None

        if model_name == 'arima':
            model_class = ARIMA(p=12, d=1, q=2)
        elif model_name == 'prophet':
            model_class = Prophet()
        elif model_name == 'randomforest':
            model_class = RandomForest(lags=lags, lags_past_covariates=lags if model_covariates else None)
        elif model_name == 'xgboost':
            model_class = XGBModel(lags=lags, lags_past_covariates=lags if model_covariates else None)
        else:
            # LightGBM (Default)
            model_class = LightGBMModel(lags=lags, lags_past_covariates=lags if model_covariates else None)

        # 5. SPLIT & BACKTEST
        split_idx = int(len(series) * 0.75)
        train, val = series[:split_idx], series[split_idx:]

        # Fit & Predict (Conditionally passing covariates)
        if model_covariates:
            model_class.fit(train, past_covariates=model_covariates)
            pred_val = model_class.predict(len(val), past_covariates=model_covariates)
        else:
            model_class.fit(train)
            pred_val = model_class.predict(len(val))

        scores = {
            "mape": round(float(mape(val, pred_val)), 2),
            "rmse": round(float(rmse(val, pred_val)), 2),
            "mae": round(float(mae(val, pred_val)), 2)
        }

        # 6. FUTURE FORECAST
        # Re-instantiate to avoid state conflicts
        if model_name == 'arima':
            model_full = ARIMA(p=12, d=1, q=2)
        elif model_name == 'prophet':
            model_full = Prophet()
        elif model_name == 'randomforest':
            model_full = RandomForest(lags=lags, lags_past_covariates=lags if model_covariates else None)
        elif model_name == 'xgboost':
            model_full = XGBModel(lags=lags, lags_past_covariates=lags if model_covariates else None)
        else:
            model_full = LightGBMModel(lags=lags, lags_past_covariates=lags if model_covariates else None)

        if model_covariates:
            model_full.fit(series, past_covariates=model_covariates)
            pred_future = model_full.predict(horizon, past_covariates=model_covariates)
        else:
            model_full.fit(series)
            pred_future = model_full.predict(horizon)

        # 7. FORMAT RESULTS
        import numpy as np
        def to_list(ts): return ts.values().flatten().tolist()

        full_vals = to_list(series)
        pred_vals_list = to_list(pred_val)
        future_vals_list = to_list(pred_future)
        
        validation_graph = []
        offset = len(train)
        for i, val in enumerate(full_vals):
            point = {"index": i, "Actual": val, "Predicted": None, "split": "Train"}
            if i >= offset:
                pred_idx = i - offset
                if pred_idx < len(pred_vals_list): point["Predicted"] = pred_vals_list[pred_idx]
                point["split"] = "Test"
            validation_graph.append(point)

        future_graph = []
        for i, val in enumerate(full_vals):
            future_graph.append({"index": i, "Actual": val, "Predicted": None, "isFuture": False})
        last_idx = len(full_vals)
        for i, val in enumerate(future_vals_list):
            future_graph.append({"index": last_idx + i, "Actual": None, "Predicted": val, "isFuture": True})

        return jsonify({
            "status": "success",
            "metrics": scores,
            "validation_data": validation_graph,
            "future_data": future_graph
        })

    except Exception as e:
        print(f"Prediction Error: {e}")
        import traceback
        traceback.print_exc()
        return jsonify({"error": str(e)}), 500

@app.route('/api/savgol', methods=['POST'])
def savgol_analysis():
    try:
        req = request.json
        full_data = req.get('data', [])
        col = req.get('column')
        window = int(req.get('window', 15))
        poly = int(req.get('poly', 3))

        if not full_data or not col:
            return jsonify({"error": "Missing data"}), 400

        df = pd.DataFrame(full_data)
        
        # Ensure column is numeric and fill NaNs
        series = pd.to_numeric(df[col], errors='coerce').fillna(0)
        
        # --- SAVGOL CONSTRAINTS ---
        # 1. Window length must be odd
        if window % 2 == 0:
            window += 1
        
        # 2. Poly order must be less than window length
        if poly >= window:
            poly = window - 1
            
        # Apply Filter
        smoothed = savgol_filter(series, window_length=window, polyorder=poly)
        
        # Calculate Residuals
        residuals = series - smoothed
        
        # Format for Recharts
        result_data = []
        indices = df.index.tolist()
        
        # Create a combined list of dicts
        for i, idx_val in enumerate(indices):
            result_data.append({
                "index": i,
                "Original": series.iloc[i],
                "Smoothed": smoothed[i],
                "Residual": residuals.iloc[i]
            })

        return jsonify({
            "status": "success",
            "data": result_data,
            "adjusted_params": {"window": window, "poly": poly}
        })

    except Exception as e:
        print(f"SAVGOL Error: {e}")
        return jsonify({"error": str(e)}), 500

@app.route('/api/savgol/export', methods=['POST'])
def savgol_export():
    try:
        req = request.json
        full_data = req.get('data', [])
        col = req.get('column')
        window = int(req.get('window', 15))
        poly = int(req.get('poly', 3))

        if not full_data or not col:
            return jsonify({"error": "Missing data"}), 400

        df = pd.DataFrame(full_data)
        
        # 1. Prepare Series
        series = pd.to_numeric(df[col], errors='coerce').fillna(0)
        
        # 2. Constraints (Odd Window, Poly < Window)
        if window % 2 == 0: window += 1
        if poly >= window: poly = window - 1
            
        # 3. Calculate
        smoothed = savgol_filter(series, window_length=window, polyorder=poly)
        residuals = series - smoothed
        
        # 4. Create New Column Names
        smooth_name = f"{col}_svsmooth_{window}_{poly}"
        resid_name = f"{col}_svresidual_{window}_{poly}"
        
        # 5. Append to DataFrame
        df[smooth_name] = smoothed
        df[resid_name] = residuals
        
        # 6. Return the UPDATED dataset
        # We return the full data so the frontend can replace its current state
        new_full_data = df.to_dict(orient='records')
        new_columns = df.columns.tolist()

        return jsonify({
            "status": "success",
            "message": f"Created columns: {smooth_name}, {resid_name}",
            "data": new_full_data,
            "columns": new_columns
        })

    except Exception as e:
        print(f"SAVGOL EXPORT Error: {e}")
        return jsonify({"error": str(e)}), 500

# --- ADD THIS TO YOUR ROUTES IN api.py ---

@app.route('/api/decomposition/analyze', methods=['POST'])
def decomposition_analyze():
    try:
        req = request.json
        full_data = req.get('data', [])
        col = req.get('column')
        method = req.get('method', 'savgol')
        outlier_method = req.get('outlierMethod', 'none')

        if not full_data or not col:
            return jsonify({"error": "Missing data"}), 400

        df = pd.DataFrame(full_data)
        series = pd.to_numeric(df[col], errors='coerce').fillna(0)
        
        # 1. APPLY SMOOTHING
        if method == 'savgol':
            window = int(req.get('savgolWindow', 15))
            poly = int(req.get('savgolPoly', 3))
            if window % 2 == 0: window += 1
            if poly >= window: poly = window - 1
            smoothed = pd.Series(savgol_filter(series, window_length=window, polyorder=poly))
        else: # Moving Average
            ma_offset = int(req.get('maOffset', 0))
            ma_size = int(req.get('maSize', 10))
            if ma_size <= 1:
                smoothed = series.copy()
            else:
                # Calculate centered MA, then shift by the offset
                smoothed = series.rolling(window=ma_size, min_periods=1, center=True).mean()
                if ma_offset != 0:
                    smoothed = smoothed.shift(ma_offset).fillna(method='bfill').fillna(method='ffill')

        # 2. CALCULATE RESIDUALS
        residuals = series - smoothed

        # 3. OUTLIER DETECTION (On Residuals)
        is_outlier = np.zeros(len(series), dtype=bool)
        if outlier_method == 'zscore':
            z = (residuals - residuals.mean()) / residuals.std()
            is_outlier = np.abs(z) > 3
        elif outlier_method == 'iqr':
            q1 = residuals.quantile(0.25)
            q3 = residuals.quantile(0.75)
            iqr = q3 - q1
            is_outlier = (residuals < q1 - 1.5 * iqr) | (residuals > q3 + 1.5 * iqr)
        elif outlier_method == 'mad':
            med = residuals.median()
            mad = np.median(np.abs(residuals - med))
            if mad == 0: mad = 1e-6
            is_outlier = np.abs(residuals - med) > 3 * mad

        # 4. FORMAT OUTPUT
        result_data = []
        for i in range(len(series)):
            result_data.append({
                "index": i,
                "Original": float(series.iloc[i]),
                "Smoothed": float(smoothed.iloc[i]),
                "Residual": float(residuals.iloc[i]),
                "is_outlier": bool(is_outlier[i])
            })

        return jsonify({"status": "success", "data": result_data})

    except Exception as e:
        print(f"Decomposition Error: {e}")
        return jsonify({"error": str(e)}), 500


@app.route('/api/decomposition/export', methods=['POST'])
def decomposition_export():
    try:
        req = request.json
        full_data = req.get('data', [])
        col = req.get('column')
        method = req.get('method', 'savgol')

        df = pd.DataFrame(full_data)
        series = pd.to_numeric(df[col], errors='coerce').fillna(0)
        
        if method == 'savgol':
            window = int(req.get('savgolWindow', 15))
            poly = int(req.get('savgolPoly', 3))
            if window % 2 == 0: window += 1
            if poly >= window: poly = window - 1
            smoothed = savgol_filter(series, window_length=window, polyorder=poly)
            label = f"sg_{window}_{poly}"
        else:
            ma_offset = int(req.get('maOffset', 0))
            ma_size = int(req.get('maSize', 10))
            if ma_size <= 1:
                smoothed = series.copy()
            else:
                s_temp = series.rolling(window=ma_size, min_periods=1, center=True).mean()
                if ma_offset != 0:
                    s_temp = s_temp.shift(ma_offset).fillna(method='bfill').fillna(method='ffill')
                smoothed = s_temp.values
            label = f"ma_{ma_size}_off{ma_offset}"

        residuals = series - smoothed
        smooth_name = f"{col}_smooth_{label}"
        resid_name = f"{col}_resid_{label}"
        
        df[smooth_name] = smoothed
        df[resid_name] = residuals

        return jsonify({
            "status": "success",
            "data": df.to_dict(orient='records'),
            "columns": df.columns.tolist()
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500    
if __name__ == '__main__':
    print("🚀 Server launching on http://127.0.0.1:5000")
    app.run(debug=True, port=5000)