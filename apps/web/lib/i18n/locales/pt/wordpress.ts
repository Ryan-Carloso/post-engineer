export const wordpressStrings = {
  accounts: {
    wordpressLabel: 'WordPress',
    wordpressDescription: 'Publique posts com imagens ou vídeos em sites WordPress auto-hospedados.',
    wordpressConnectTitle: 'Conectar WordPress',
    wordpressConnectHint:
      'Informe a URL do site WordPress, o usuário e uma Application Password. Crie uma em Usuários → Perfil → Application Passwords; ela só autoriza a REST API e pode ser revogada a qualquer momento.',
    wordpressSiteUrlLabel: 'URL do site (ex.: https://exemplo.com ou https://exemplo.com/blog)',
    wordpressUsernameLabel: 'Usuário do WordPress',
    wordpressApplicationPasswordLabel: 'Application Password',
    wordpressConnect: 'Conectar WordPress',
    wordpressSecurityHint:
      'A Application Password fica guardada criptografada e nunca é mostrada de novo. O WordPress exige HTTPS. Use uma conta Autor, Editor ou Administrador que possa enviar mídia e publicar posts.',
    wordpressConnectError: 'Não foi possível conectar o WordPress. Verifique a URL do site, o usuário e a Application Password.',
    wordpressInvalidUrlError: 'Informe uma URL de site WordPress válida (por exemplo https://exemplo.com ou https://exemplo.com/blog).',
    wordpressRequiresHttpsError: 'O WordPress exige HTTPS. Use uma URL https://: Application Passwords nunca são enviadas por HTTP.',
    wordpressSiteUnreachableError: 'Não foi possível acessar a REST API do WordPress neste site. Verifique a URL e tente novamente.',
    wordpressRestDisabledError:
      'A REST API do WordPress não foi encontrada neste site. Verifique a URL e se a REST API está ativa e não está bloqueada por um plugin ou regra de segurança.',
    wordpressCredentialRejectedError:
      'O WordPress rejeitou o usuário ou a Application Password. Confira as credenciais e remova os espaços da Application Password.',
    wordpressPermissionDeniedError:
      'Este usuário do WordPress não tem permissão para publicar posts e enviar mídia. Use uma conta Autor, Editor ou Administrador.',
    wordpressUnsafeHostError: 'Esse endereço de site WordPress aponta para uma rede privada ou insegura e não pode ser acessado.',
    wordpressInvalidRestLinkError: 'O site divulgou um link inválido da REST API do WordPress. Verifique a URL e tente novamente.',
    wordpressCrossOriginRedirectError:
      'O site WordPress redirecionou para outro domínio. Credenciais nunca são encaminhadas para outro site; verifique a URL.',
    wordpressPortBlockedError: 'Sites WordPress precisam usar a porta HTTPS padrão (443).',
    wordpressRequiresApplicationPassword:
      'O WordPress conecta com URL do site, usuário e Application Password, não com login OAuth. Abra a página de contas para conectar.',
  },
};
