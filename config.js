// Supabase connection for the team hub and the public contact form.
// Leave both empty to run the hub in demo mode (data stays in this browser).
// Find these in Supabase: Project Settings > API. The anon key is meant to be public:
// row level security in supabase/schema.sql is what protects the data.
window.MAXANDU_CONFIG = {
  supabaseUrl: '',      // e.g. 'https://abcdefghijkl.supabase.co'
  supabaseAnonKey: ''   // the "anon" / "publishable" key, never the service_role key
};
