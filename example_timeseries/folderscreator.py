import os
import random
import pandas as pd
import numpy as np
def create_folders_with_csv(target_dir, num_folders):
    os.makedirs(target_dir, exist_ok=True)
    
    for i in range(1, num_folders + 1):
        folder_path = os.path.join(target_dir, str(i))
        os.makedirs(folder_path, exist_ok=True)
        
        num_csvs = random.randint(1, 5)
        for j in range(1, num_csvs + 1):
            num_rows = random.randint(50, 200)
            columns = [chr(96 + k) for k in range(1, j + 1)]  # ['a'], ['a','b'], ...
            data = {col: [random.random() for _ in range(num_rows)] for col in columns}
            df = pd.DataFrame(data)
            df['time'] = np.arange(num_rows)
            csv_filename = os.path.join(folder_path, f"{j}.csv")
            df.to_csv(csv_filename, index=False)
    
    print(f"Created {num_folders} folders in '{target_dir}' with random CSV files.")

# Example usage:
create_folders_with_csv("target", 25)