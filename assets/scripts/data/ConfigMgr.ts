import { JsonAsset, assetManager } from 'cc';
import type {
  CarConfigFile,
  CarConfigItem,
  EconomyConfigFile,
  LevelRefreshConfigFile,
  OrderConfigFile,
  POIConfigFile,
  PassengerConfigFile,
  PassengerConfigItem,
  TextConfigFile,
} from './ConfigTypes';

export interface LoadedConfigs {
  cars: CarConfigFile;
  economy: EconomyConfigFile;
  orders: OrderConfigFile;
  passengers: PassengerConfigFile;
  pois: POIConfigFile;
  texts: TextConfigFile;
  levels: LevelRefreshConfigFile;
}

/**
 * 配置表加载与查询中心（全部策划数值来源于 JSON 配置表）
 */
class ConfigManager {
  private configs: LoadedConfigs | null = null;

  get isLoaded(): boolean {
    return this.configs !== null;
  }

  injectForTest(configs: LoadedConfigs): void {
    this.configs = configs;
  }

  async loadFromBundle(bundleName = 'bundle_base'): Promise<LoadedConfigs> {
    if (this.configs) return this.configs;

    const bundle = await new Promise<ReturnType<typeof assetManager.getBundle>>((resolve, reject) => {
      const existing = assetManager.getBundle(bundleName);
      if (existing) {
        resolve(existing);
        return;
      }
      assetManager.loadBundle(bundleName, (err, loaded) => {
        if (err || !loaded) reject(err ?? new Error(`Failed to load bundle ${bundleName}`));
        else resolve(loaded);
      });
    });

    if (!bundle) {
      throw new Error(`Bundle ${bundleName} unavailable`);
    }

    const loadJson = <T>(path: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        bundle.load(path, JsonAsset, (err, asset) => {
          if (err || !asset) reject(err ?? new Error(`Missing config ${path}`));
          else resolve(asset.json as T);
        });
      });

    const [cars, economy, orders, passengers, pois, texts, levels] = await Promise.all([
      loadJson<CarConfigFile>('configs/CarConfig'),
      loadJson<EconomyConfigFile>('configs/EconomyConfig'),
      loadJson<OrderConfigFile>('configs/OrderConfig'),
      loadJson<PassengerConfigFile>('configs/PassengerConfig'),
      loadJson<POIConfigFile>('configs/POIConfig'),
      loadJson<TextConfigFile>('configs/TextConfig'),
      loadJson<LevelRefreshConfigFile>('configs/LevelRefreshConfig'),
    ]);

    this.configs = { cars, economy, orders, passengers, pois, texts, levels };
    return this.configs;
  }

  get all(): LoadedConfigs {
    if (!this.configs) {
      throw new Error('ConfigMgr accessed before loadFromBundle/injectForTest');
    }
    return this.configs;
  }

  getCar(id: string): CarConfigItem {
    const car = this.all.cars.cars.find((c) => c.id === id);
    if (!car) throw new Error(`Unknown car id: ${id}`);
    return car;
  }

  getPassenger(id: string): PassengerConfigItem {
    const p = this.all.passengers.passengers.find((item) => item.id === id);
    if (!p) throw new Error(`Unknown passenger id: ${id}`);
    return p;
  }
}

export const ConfigMgr = new ConfigManager();
