import mongoose from 'mongoose'

const MONGODB_URI = process.env.DATABASE_URL

interface MongooseCache {
  conn: typeof mongoose | null
  promise: Promise<typeof mongoose> | null
}

const cached: MongooseCache = (global as any).mongoose || { conn: null, promise: null }

export async function connectDB() {
  if (cached.conn) {
    return cached.conn
  }

  if (!MONGODB_URI) {
    throw new Error('Please define the DATABASE_URL environment variable')
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGODB_URI).then((mongoose) => {
      return mongoose
    })
  }

  try {
    cached.conn = await cached.promise
  } catch (err) {
    // Reset the cached promise on failure so the next call retries a fresh connection.
    // Without this, a single failed connect (e.g. DB down at boot) poisons the cache and
    // every later request keeps awaiting the same rejected promise until the process restarts.
    cached.promise = null
    throw err
  }
  return cached.conn
}

if (process.env.NODE_ENV !== 'production') {
  ;(global as any).mongoose = cached
}
