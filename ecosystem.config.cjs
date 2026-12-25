module.exports = {
  apps: [
    {
      name: 'nusaotp-gateway',
      script: 'npx',
      args: 'tsx server.ts',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      autorestart: true,
      watch: false,
      max_restarts: 50,
      restart_delay: 3000,
      max_memory_restart: '512M',
    },
  ],
};
