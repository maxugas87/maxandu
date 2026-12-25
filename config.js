// Supabase connection for the team hub and the public contact form.
// Leave both empty to run the hub in demo mode (data stays in this browser).
// The publishable key is meant to be public: row level security in
// supabase/schema.sql is what protects the data. Never put a secret or
// service_role key here.
window.MAXANDU_CONFIG = {
  supabaseUrl: 'https://bpmkwxeahpgkcozzroon.supabase.co',
  supabaseAnonKey: 'sb_publishable_BQAlUfqTtDPZPUHVXhuLgw_fKQ2YZeF',
  // Business mailing address for the footer of cold emails copied from Site check
  // (anti-spam laws require one). A PO box or registered office address works.
  mailingAddress: '',
  // Client upload form (Google Form prefilled link). Put CLIENTNAME where the business name goes;
  // the build tracker swaps in each client's name. Leave empty to hide the link.
  // Google PageSpeed API key for Site check's Google scores. Restrict it in Google Cloud to the
  // PageSpeed Insights API and to the website elevensixfour.com/* before putting it here.
  pagespeedKey: 'AIzaSyBnR3_7P5bTf0W1M-dvT839G4wswdHr70Y',
  // Files-only form ("XIVIIV: send more files"), for clients who still owe files. Same CLIENTNAME rule. Leave empty to hide it.
  filesFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSfUCta7pW60vWiiEaolpvCLZQ86u4wwAtE8YSQCOy5LQXAT-w/viewform?usp=pp_url&entry.572550545=CLIENTNAME',
  uploadFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLScWAmcWwe4bcrwPlP4JdpFrEOWwcPpjkaqbO3-Bx-A6K2UGaA/viewform?usp=pp_url&entry.35622493=CLIENTNAME'
};
